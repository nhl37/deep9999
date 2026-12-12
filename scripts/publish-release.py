#!/usr/bin/env python3
"""Deep9999 发布包统一入口。

流程：升版本号 → typecheck → 构建 Linux AppImage → 打 zip（保留 +x）→ 生成 SHA256SUMS
      → 替换 GitHub / GitCode Release 里受管的附件 → 输出国内与海外直链。

凭证从 ~/.config/deep9999/release.env 读取（GITHUB_TOKEN / GITCODE_TOKEN），不入库。

用法：
  python3 scripts/publish-release.py --version 1.0.0              # 全流程
  python3 scripts/publish-release.py --version 1.0.0 --upload-only  # 跳过构建，只重传
  python3 scripts/publish-release.py --version 1.0.0 --only gitcode # 只传一个平台
  python3 scripts/publish-release.py --check                       # 只检查凭证与现有附件
"""
import argparse
import json
import os
import re
import subprocess
import sys
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DESKTOP = ROOT / "desktop"
RELEASE = DESKTOP / "release"
ENV_FILE = Path.home() / ".config" / "deep9999" / "release.env"
FALLBACK_CJS = DESKTOP / "scripts" / "copyfile-fallback.cjs"

GH_OWNER, GH_REPO = "nhl37", "deep9999"
GC_OWNER, GC_REPO = "ninghao37", "deep9999"
TAG_PREFIX = "v"

def managed_patterns(files):
    """按本次上传的文件推导要删除的旧附件：同名平台后缀的任意历史版本 + 校验和。"""
    pats = []
    for f in files:
        if f.name == "SHA256SUMS.txt":
            pats.append(re.compile(r"^SHA256SUMS\.txt$"))
            continue
        m = re.match(r"^Deep9999-[\d.]+-(.+)$", f.name)
        if m:
            pats.append(re.compile(r"^Deep9999-[\d.]+-" + re.escape(m.group(1)) + r"$"))
    return pats


def is_managed(name, pats):
    return any(p.match(name) for p in pats)


def log(msg):
    print(f"[publish] {msg}", flush=True)


def load_tokens():
    if not ENV_FILE.exists():
        sys.exit(f"缺少凭证文件：{ENV_FILE}")
    env = {}
    for line in ENV_FILE.read_text().splitlines():
        line = line.strip()
        if line and not line.startswith("#") and "=" in line:
            k, v = line.split("=", 1)
            env[k.strip()] = v.strip()
    for key in ("GITHUB_TOKEN", "GITCODE_TOKEN"):
        if not env.get(key):
            sys.exit(f"{ENV_FILE} 缺少 {key}")
    return env


def run(cmd, cwd=None, extra_env=None):
    e = os.environ.copy()
    if extra_env:
        e.update(extra_env)
    log(" ".join(str(c) for c in cmd))
    subprocess.run([str(c) for c in cmd], cwd=cwd or ROOT, env=e, check=True)


def bump_version(version):
    pkg = DESKTOP / "package.json"
    lock = DESKTOP / "package-lock.json"
    for path in (pkg, lock):
        text = path.read_text()
        # package.json / lock 顶层与 packages[""] 三处
        out = re.sub(r'("name":\s*"deep9999-desktop",\s*\n\s*"version":\s*")[^"]+(")',
                     lambda m: m.group(1) + version + m.group(2), text)
        if out == text:
            log(f"{path.name} 版本已是 {version}（无需修改）")
        else:
            path.write_text(out)
            log(f"{path.name} 版本改为 {version}")


def build(platforms):
    env = {
        "CODEBUDDY_SAFE_DELETE_ENABLED": "0",
        "NODE_OPTIONS": f"--require {FALLBACK_CJS}",
    }
    run(["npm", "run", "typecheck"], cwd=DESKTOP, extra_env=env)
    run(["npm", "run", "build:obfuscate"], cwd=DESKTOP, extra_env=env)
    builder = DESKTOP / "node_modules" / ".bin" / "electron-builder"
    for plat in platforms:
        args = [builder, "--linux"] if plat == "linux" else (
            [builder, "--win", "-c.win.signAndEditExecutable=false"] if plat == "windows" else None
        )
        if args is None:
            sys.exit(f"不支持的平台：{plat}")
        run(args, cwd=DESKTOP, extra_env=env)


def collect_files(version):
    """收集本次要上传的发布包：该版本的 AppImage/zip + AppImage 的权限 zip + 校验和。"""
    app = RELEASE / f"Deep9999-{version}-linux-x64.AppImage"
    if not app.exists():
        sys.exit(f"找不到构建产物：{app}")
    run(["chmod", "+x", app])
    zpath = RELEASE / f"{app.name}.zip"
    run(["zip", "-q", "-9", "-FS", zpath, app.name], cwd=RELEASE)
    info = subprocess.run(["zipinfo", "-l", zpath], capture_output=True, text=True, check=True).stdout
    if "-rwx" not in info:
        sys.exit("zip 内 AppImage 缺少执行权限，停止发布")
    log(f"zip 已生成并保留 +x：{zpath.name}")

    # 上传集：仅本次版本构建出的包（含 AppImage 的权限 zip）
    upload = [app, zpath]
    for f in sorted(RELEASE.glob(f"Deep9999-{version}-*")):
        if f.is_file() and not f.name.endswith(".blockmap") and f not in upload:
            upload.append(f)
    # 校验和覆盖上传集 + Release 上仍保留的旧平台包（不受管 = 未重打，如 mac）
    checksum_set = list(upload)
    pats = managed_patterns(upload)
    for f in sorted(RELEASE.glob("Deep9999-*")):
        if (f.is_file() and not f.name.endswith(".blockmap")
                and f not in checksum_set and not is_managed(f.name, pats)):
            checksum_set.append(f)
    sums = RELEASE / "SHA256SUMS.txt"
    lines = [
        subprocess.run(["sha256sum", f.name], cwd=RELEASE, capture_output=True, text=True, check=True).stdout.strip()
        for f in checksum_set
    ]
    sums.write_text("\n".join(lines) + "\n")
    log(f"校验和已生成：{sums.name}（{len(lines)} 项）")
    return upload + [sums]


def gh_request(method, url, token, body=None, headers=None):
    h = {"Authorization": f"Bearer {token}", "Accept": "application/vnd.github+json"}
    if headers:
        h.update(headers)
    req = urllib.request.Request(url, data=body, headers=h, method=method)
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            raw = r.read()
            return json.loads(raw) if raw else None
    except urllib.error.HTTPError as e:
        if e.code in (403, 404) and method in ("POST", "DELETE"):
            sys.exit(
                "GitHub 写操作被拒（HTTP "
                + str(e.code)
                + "）：令牌缺少 repo scope 或无关联。请重新生成 classic token 并勾选 repo。"
            )
        raise


def gc_request(method, url, token, body=None, headers=None):
    sep = "&" if "?" in url else "?"
    url = f"{url}{sep}access_token={urllib.parse.quote(token)}"
    h = {"Accept": "application/json"}
    if headers:
        h.update(headers)
    req = urllib.request.Request(url, data=body, headers=h, method=method)
    with urllib.request.urlopen(req, timeout=60) as r:
        raw = r.read()
        return json.loads(raw) if raw else None


def upload_github(version, files, token, pats):
    tag = TAG_PREFIX + version
    rel = gh_request("GET", f"https://api.github.com/repos/{GH_OWNER}/{GH_REPO}/releases/tags/{tag}", token)
    rid = rel["id"]
    for a in rel.get("assets", []):
        if is_managed(a["name"], pats):
            gh_request("DELETE", f"https://api.github.com/repos/{GH_OWNER}/{GH_REPO}/releases/assets/{a['id']}", token)
            log(f"GitHub 删除旧附件：{a['name']}")
    urls = []
    for f in files:
        url = f"https://uploads.github.com/repos/{GH_OWNER}/{GH_REPO}/releases/{rid}/assets?name={urllib.parse.quote(f.name)}"
        with open(f, "rb") as fh:
            asset = gh_request("POST", url, token, body=fh.read(),
                               headers={"Content-Type": "application/octet-stream"})
        urls.append(asset["browser_download_url"])
        log(f"GitHub 上传：{f.name}")
    return urls


def upload_gitcode(version, files, token, pats):
    tag = TAG_PREFIX + version
    rels = gc_request("GET", f"https://api.gitcode.com/api/v5/repos/{GC_OWNER}/{GC_REPO}/releases?per_page=20", token)
    rel = next(r for r in rels if r.get("tag_name") == tag)
    for a in rel.get("assets", []):
        if is_managed(a.get("name", ""), pats):
            gc_request("DELETE", f"https://api.gitcode.com/api/v5/repos/{GC_OWNER}/{GC_REPO}/releases/{tag}/attach_files/{a['id']}", token)
            log(f"GitCode 删除旧附件：{a['name']}")
    urls = []
    for f in files:
        q = urllib.parse.urlencode({"file_name": f.name})
        meta = gc_request("GET", f"https://api.gitcode.com/api/v5/repos/{GC_OWNER}/{GC_REPO}/releases/{tag}/upload_url?{q}", token)
        with open(f, "rb") as fh:
            body = fh.read()
        req = urllib.request.Request(meta["url"], data=body, headers=meta["headers"], method="PUT")
        with urllib.request.urlopen(req, timeout=600) as r:
            if r.status != 200:
                sys.exit(f"GitCode 上传失败：{f.name} HTTP {r.status}")
        urls.append(f"https://gitcode.com/{GC_OWNER}/{GC_REPO}/releases/download/{tag}/{f.name}")
        log(f"GitCode 上传：{f.name}")
    return urls


def check(tokens, version):
    tag = TAG_PREFIX + version
    gh = gh_request("GET", f"https://api.github.com/repos/{GH_OWNER}/{GH_REPO}/releases/tags/{tag}", tokens["GITHUB_TOKEN"])
    gc = gc_request("GET", f"https://api.gitcode.com/api/v5/repos/{GC_OWNER}/{GC_REPO}/releases?per_page=20", tokens["GITCODE_TOKEN"])
    gc = next(r for r in gc if r.get("tag_name") == tag)
    for name, rel in (("GitHub", gh), ("GitCode", gc)):
        print(f"{name} {tag}: " + ", ".join(a["name"] for a in rel.get("assets", []) if a.get("type", "upload") != "source"))


def main():
    p = argparse.ArgumentParser(description="Deep9999 发布包统一入口")
    p.add_argument("--version", required=True, help="版本号，如 1.0.0")
    p.add_argument("--skip-bump", action="store_true", help="不改版本号")
    p.add_argument("--upload-only", action="store_true", help="跳过构建，只重新打包/上传现有产物")
    p.add_argument("--platforms", default="linux,windows", help="构建平台，逗号分隔：linux,windows（默认两者）")
    p.add_argument("--only", choices=["github", "gitcode"], help="只上传一个平台")
    p.add_argument("--files", help="只上传指定文件，逗号分隔（如 Deep9999-1.0.0-windows-x64.zip）；版本号与校验和仍会重算")
    p.add_argument("--check", action="store_true", help="只检查凭证与 Release 附件")
    args = p.parse_args()

    tokens = load_tokens()
    if args.check:
        check(tokens, args.version)
        return

    if not args.upload_only:
        if not args.skip_bump:
            bump_version(args.version)
        build([x.strip() for x in args.platforms.split(",") if x.strip()])
    files = collect_files(args.version)
    if args.files:
        want = [x.strip() for x in args.files.split(",") if x.strip()]
        have = {f.name for f in files}
        missing = [x for x in want if x not in have]
        if missing:
            sys.exit(f"找不到文件：{', '.join(missing)}")
        files = [f for f in files if f.name in set(want)]
    pats = managed_patterns(files)

    log("上传文件：" + ", ".join(f.name for f in files))
    if args.only != "gitcode":
        for url in upload_github(args.version, files, tokens["GITHUB_TOKEN"], pats):
            print(url)
    if args.only != "github":
        for url in upload_gitcode(args.version, files, tokens["GITCODE_TOKEN"], pats):
            print(url)


if __name__ == "__main__":
    main()
