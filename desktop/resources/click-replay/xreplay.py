#!/usr/bin/env python3
"""deep9999 操作回放引擎：X11 录制与回放。

为什么是 Python：Electron 主进程没有监听/注入系统输入的能力，Node 侧要上原生模块
（node-gyp 编译 + 跨 Electron ABI），而 ctypes 调 libX11/libXtst、subprocess 调 xinput
零依赖、随包可读。代价是只对 X11 / XWayland 窗口有效，Wayland 原生窗口既录不到也点不到。

录制走 `xinput test-xi2 --root`：XRecord 扩展在 XWayland 上能建上下文却收不到事件，
xinput 是同一份服务端事件流的文本视图，实测可靠（注入的点击也能看见，便于自测）。
回放走 XTest 注入，无需任何权限申请。

子命令：
  record --out <script.json> [--title 名字]   录制，Esc 结束（Esc 不入脚本）
  replay --script <script.json>               回放，Esc 中止
  probe                                       环境探测

进度一行一个 JSON 到 stdout，主进程逐行解析；错误为 {"ev":"error"}。
"""

import ctypes
import ctypes.util
import json
import os
import re
import subprocess
import sys
import threading
import time

# ── 常量 ───────────────────────────────────────────────────────────────
TYPE_KEY_PRESS = 2
TYPE_BUTTON_PRESS = 4
KEYCODE_ESCAPE = 9
SHIFT_MASK = 1 << 0

MIN_GAP_MS = 20          # 太快会把上一步刚弹出的界面吃掉
MAX_GAP_MS = 4000        # 回放时把真实间隔夹住：等太久没有意义，还会让整条脚本拖到超时
RECORD_MAX_GAP_MS = 60_000
DEFAULT_GAP_MS = 250

SHOT_HINT = "屏幕截图由桌面端负责，本引擎不参与"


def emit(**payload):
    sys.stdout.write(json.dumps(payload, ensure_ascii=False) + "\n")
    sys.stdout.flush()


class X11:
    def __init__(self):
        self.xlib = ctypes.CDLL(ctypes.util.find_library("X11") or "libX11.so.6")
        try:
            self.xtst = ctypes.CDLL(ctypes.util.find_library("Xtst") or "libXtst.so.6")
        except OSError:
            self.xtst = None
        self._declare()

    def _declare(self):
        x = self.xlib
        x.XOpenDisplay.restype = ctypes.c_void_p
        x.XOpenDisplay.argtypes = [ctypes.c_char_p]
        x.XDefaultRootWindow.restype = ctypes.c_ulong
        x.XDefaultRootWindow.argtypes = [ctypes.c_void_p]
        x.XDefaultScreen.argtypes = [ctypes.c_void_p]
        x.XDisplayWidth.argtypes = [ctypes.c_void_p, ctypes.c_int]
        x.XDisplayHeight.argtypes = [ctypes.c_void_p, ctypes.c_int]
        x.XFlush.argtypes = [ctypes.c_void_p]
        x.XSync.argtypes = [ctypes.c_void_p, ctypes.c_int]
        x.XkbKeycodeToKeysym.restype = ctypes.c_ulong
        x.XkbKeycodeToKeysym.argtypes = [ctypes.c_void_p, ctypes.c_ubyte, ctypes.c_int, ctypes.c_int]
        x.XKeysymToKeycode.restype = ctypes.c_ubyte
        x.XKeysymToKeycode.argtypes = [ctypes.c_void_p, ctypes.c_ulong]
        x.XStringToKeysym.restype = ctypes.c_ulong
        x.XStringToKeysym.argtypes = [ctypes.c_char_p]
        x.XQueryKeymap.argtypes = [ctypes.c_void_p, ctypes.c_char_p]
        if self.xtst:
            t = self.xtst
            t.XTestFakeMotionEvent.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_int,
                                               ctypes.c_int, ctypes.c_ulong]
            t.XTestFakeButtonEvent.argtypes = [ctypes.c_void_p, ctypes.c_uint, ctypes.c_int,
                                               ctypes.c_ulong]
            t.XTestFakeKeyEvent.argtypes = [ctypes.c_void_p, ctypes.c_uint, ctypes.c_int,
                                            ctypes.c_ulong]

    def open(self):
        dpy = self.xlib.XOpenDisplay(None)
        if not dpy:
            raise RuntimeError("连不上 X display（DISPLAY 未设置或不可用）")
        return dpy


# ── 键位 ───────────────────────────────────────────────────────────────
SPECIAL_KEYS = ("Return", "Tab", "BackSpace", "Escape", "Up", "Down", "Left", "Right", "Delete")


def keysym_char(keysym):
    """Latin-1 区间的 keysym 值等于 ASCII，可直接当字符用。"""
    if 0x20 <= keysym <= 0x7E:
        return chr(keysym)
    return None


def build_char_map(x, dpy):
    """字符 → (keycode, 需要 Shift)：扫全部 keycode 的两级 keysym。"""
    mapping = {}
    for keycode in range(8, 256):
        for level in (0, 1):
            char = keysym_char(x.xlib.XkbKeycodeToKeysym(dpy, keycode, 0, level))
            if char and char not in mapping:
                mapping[char] = (keycode, level == 1)
    return mapping


def keycode_to_char(x, dpy, keycode, shift):
    char = keysym_char(x.xlib.XkbKeycodeToKeysym(dpy, keycode, 0, 1 if shift else 0))
    if char:
        return char
    # NumLock 等会改 level，取 level 0 再兜一次
    return keysym_char(x.xlib.XkbKeycodeToKeysym(dpy, keycode, 0, 0))


def keycode_special_name(x, dpy, keycode):
    for name in SPECIAL_KEYS:
        if x.xlib.XKeysymToKeycode(dpy, x.xlib.XStringToKeysym(name.encode())) == keycode:
            return name
    return None


# ── 录制 ───────────────────────────────────────────────────────────────
BLOCK_START = re.compile(r"^EVENT type (\d+) \((\w+)\)")
ROOT_LINE = re.compile(r"^\s+root:\s*(-?\d+)\.\d+/(-?\d+)\.\d+")
TIME_LINE = re.compile(r"^\s+time:\s*(\d+)")
DETAIL_LINE = re.compile(r"^\s+detail:\s*(\d+)")
MODIFIER_LINE = re.compile(r"^\s+modifiers:.*effective:\s*0x([0-9a-fA-F]+)")


def cmd_record(args):
    out_path = args.get("out")
    if not out_path:
        emit(ev="error", message="缺少 --out")
        return 1

    x = X11()
    dpy = x.open()
    screen = x.xlib.XDefaultScreen(dpy)
    width = x.xlib.XDisplayWidth(dpy, screen)
    height = x.xlib.XDisplayHeight(dpy, screen)

    try:
        proc = subprocess.Popen(
            ["xinput", "test-xi2", "--root"],
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            text=True,
            bufsize=1,
            env={**os.environ, "LANG": "C", "LC_ALL": "C"},
        )
    except FileNotFoundError:
        emit(ev="error", message="系统缺少 xinput，无法录制鼠标动作")
        return 1

    steps = []
    pending = []          # 连续键入聚合成一条 type 步骤
    last_time = [None]
    seen = set()          # 同一事件会按设备重复上报，用 (time,type,detail,坐标) 去重
    stopped = [False]

    def gap_for(server_time):
        if last_time[0] is None or server_time is None:
            last_time[0] = server_time
            return DEFAULT_GAP_MS
        gap = int(server_time - last_time[0])
        last_time[0] = server_time
        return max(MIN_GAP_MS, min(gap, RECORD_MAX_GAP_MS))

    def flush_text():
        if not pending:
            return
        text = "".join(pending)
        pending.clear()
        steps.append({"kind": "type", "text": text, "gapMs": DEFAULT_GAP_MS})
        emit(ev="typed", text=text, count=len(steps))

    def handle(block):
        if stopped[0] or not block:
            return
        kind = block.get("type")
        detail = block.get("detail")
        root = block.get("root")
        stamp = block.get("time")
        if kind not in (TYPE_BUTTON_PRESS, TYPE_KEY_PRESS) or detail is None:
            return
        key = (stamp, kind, detail, root)
        if key in seen:
            return
        seen.add(key)

        if kind == TYPE_BUTTON_PRESS:
            if detail not in (1, 2, 3) or not root:
                return
            flush_text()
            steps.append({"kind": "click", "x": root[0], "y": root[1],
                          "button": detail, "gapMs": gap_for(stamp)})
            emit(ev="step", index=len(steps), kind="click", x=root[0], y=root[1])
            return

        if detail == KEYCODE_ESCAPE:
            stopped[0] = True
            return
        name = keycode_special_name(x, dpy, detail)
        if name:
            flush_text()
            steps.append({"kind": "key", "key": name, "gapMs": gap_for(stamp)})
            emit(ev="step", index=len(steps), kind="key", key=name)
            return
        char = keycode_to_char(x, dpy, detail, block.get("shift", False))
        if char:
            if not pending:
                gap_for(stamp)
            pending.append(char)
            emit(ev="typing", text="".join(pending))

    emit(ev="ready", width=width, height=height, hint="操作被测程序，按 Esc 结束录制")

    # 界面点「停止」时主进程往 stdin 写 stop：终止 xinput 就能让下面的 for 循环结束。
    def watch_stdin():
        for line in sys.stdin:
            if line.strip() in ("stop", "quit"):
                stopped[0] = True
                try:
                    proc.terminate()
                except Exception:
                    pass
                return

    threading.Thread(target=watch_stdin, daemon=True).start()

    block = {}
    try:
        for line in proc.stdout:
            if stopped[0]:
                break
            match = BLOCK_START.match(line)
            if match:
                handle(block)
                block = {"type": int(match.group(1)), "name": match.group(2)}
                continue
            for pattern, field in ((ROOT_LINE, "root"), (TIME_LINE, "time"), (DETAIL_LINE, "detail")):
                found = pattern.match(line)
                if found:
                    if field == "root":
                        block["root"] = (int(found.group(1)), int(found.group(2)))
                    else:
                        block[field] = int(found.group(1))
                    break
            else:
                mods = MODIFIER_LINE.match(line)
                if mods:
                    block["shift"] = bool(int(mods.group(1), 16) & SHIFT_MASK)
        handle(block)
    finally:
        try:
            proc.terminate()
            proc.wait(timeout=2)
        except Exception:
            pass

    flush_text()
    script = {
        "version": 1,
        "engine": "x11",
        "title": args.get("title") or "",
        "createdAt": time.strftime("%Y-%m-%dT%H:%M:%S"),
        "screen": {"width": width, "height": height},
        "steps": steps,
    }
    os.makedirs(os.path.dirname(os.path.abspath(out_path)) or ".", exist_ok=True)
    with open(out_path, "w", encoding="utf-8") as handle_out:
        json.dump(script, handle_out, ensure_ascii=False, indent=2)
    emit(ev="stopped", steps=len(steps), script=out_path, cancelled=not stopped[0])
    return 0


# ── 回放 ───────────────────────────────────────────────────────────────
def escape_pressed(x, dpy):
    buf = ctypes.create_string_buffer(32)
    x.xlib.XQueryKeymap(dpy, buf)
    return bool(buf.raw[KEYCODE_ESCAPE // 8] & (1 << (KEYCODE_ESCAPE % 8)))


def cmd_replay(args):
    script_path = args.get("script")
    if not script_path or not os.path.isfile(script_path):
        emit(ev="error", message=f"脚本不存在：{script_path}")
        return 1
    with open(script_path, "r", encoding="utf-8") as handle:
        script = json.load(handle)

    x = X11()
    dpy = x.open()
    if not x.xtst:
        emit(ev="error", message="缺少 libXtst，无法注入点击")
        return 1
    t = x.xtst
    char_map = build_char_map(x, dpy)
    shift_code = x.xlib.XKeysymToKeycode(dpy, x.xlib.XStringToKeysym(b"Shift_L"))

    steps = script.get("steps") or []
    emit(ev="start", steps=len(steps), script=script_path)
    failed = 0
    executed = 0

    def tap_key(keycode, shift=False):
        if shift and shift_code:
            t.XTestFakeKeyEvent(dpy, shift_code, 1, 0)
        t.XTestFakeKeyEvent(dpy, keycode, 1, 0)
        t.XTestFakeKeyEvent(dpy, keycode, 0, 0)
        if shift and shift_code:
            t.XTestFakeKeyEvent(dpy, shift_code, 0, 0)
        x.xlib.XFlush(dpy)

    for index, step in enumerate(steps, start=1):
        if escape_pressed(x, dpy):
            emit(ev="aborted", index=index, executed=executed)
            return 2
        gap = int(step.get("gapMs") or DEFAULT_GAP_MS)
        time.sleep(max(MIN_GAP_MS, min(gap, MAX_GAP_MS)) / 1000.0)
        started = time.monotonic()
        kind = step.get("kind")
        note = ""
        try:
            if kind == "click":
                t.XTestFakeMotionEvent(dpy, -1, int(step["x"]), int(step["y"]), 0)
                button = int(step.get("button") or 1)
                t.XTestFakeButtonEvent(dpy, button, 1, 0)
                t.XTestFakeButtonEvent(dpy, button, 0, 0)
                x.xlib.XFlush(dpy)
            elif kind == "type":
                for char in str(step.get("text") or ""):
                    entry = char_map.get(char)
                    if not entry:
                        note = f"字符 {char!r} 无对应键位，已跳过"
                        continue
                    tap_key(entry[0], entry[1])
                    time.sleep(0.01)
            elif kind == "key":
                name = str(step.get("key") or "")
                keycode = x.xlib.XKeysymToKeycode(dpy, x.xlib.XStringToKeysym(name.encode()))
                if not keycode:
                    note = f"未知按键 {name}"
                    failed += 1
                else:
                    tap_key(keycode)
            else:
                note = f"未知步骤类型 {kind}"
                failed += 1
        except Exception as error:  # 单步失败不中断整条脚本
            note = str(error)
            failed += 1
        executed += 1
        emit(ev="step", index=index, kind=kind, ok=not note,
             ms=int((time.monotonic() - started) * 1000), note=note)

    emit(ev="done", steps=len(steps), executed=executed, failed=failed)
    return 0


# ── 环境探测 ───────────────────────────────────────────────────────────
def cmd_probe(_args):
    session = os.environ.get("XDG_SESSION_TYPE", "")
    info = {"ev": "probe", "session": session, "display": os.environ.get("DISPLAY", "")}
    if not shutil_which("xinput"):
        info.update(available=False, message="系统缺少 xinput，无法录制鼠标动作")
        emit(**info)
        return 1
    try:
        x = X11()
        dpy = x.open()
        screen = x.xlib.XDefaultScreen(dpy)
        info["width"] = x.xlib.XDisplayWidth(dpy, screen)
        info["height"] = x.xlib.XDisplayHeight(dpy, screen)
        info["inject"] = bool(x.xtst)
    except Exception as error:
        info.update(available=False, message=str(error))
        emit(**info)
        return 1
    info["available"] = bool(info.get("inject"))
    if session == "wayland":
        info["warning"] = "Wayland 会话下只对 XWayland（X11）窗口有效，原生 Wayland 窗口录不到也点不到"
    emit(**info)
    return 0 if info["available"] else 1


def shutil_which(name):
    for folder in os.environ.get("PATH", "").split(os.pathsep):
        candidate = os.path.join(folder, name)
        if os.path.isfile(candidate) and os.access(candidate, os.X_OK):
            return candidate
    return None


COMMANDS = {"record": cmd_record, "replay": cmd_replay, "probe": cmd_probe}


def main(argv):
    if len(argv) < 2 or argv[1] not in COMMANDS:
        emit(ev="error", message="用法：xreplay.py <record|replay|probe> [--key value]")
        return 1
    args = {}
    rest = argv[2:]
    index = 0
    while index < len(rest):
        token = rest[index]
        if token.startswith("--"):
            args[token[2:]] = rest[index + 1] if index + 1 < len(rest) else ""
            index += 2
        else:
            index += 1
    try:
        return COMMANDS[argv[1]](args)
    except Exception as error:
        emit(ev="error", message=str(error))
        return 1


if __name__ == "__main__":
    code = main(sys.argv)
    sys.stdout.flush()
    # Xlib 的显示连接在退出时被 free 会把堆弄乱，直接 _exit 跳过解释器清理。
    os._exit(code)
