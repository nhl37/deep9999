"""从宿主 styles.css 抽出所有 .pi-* / editor-pane / project-info-pane 规则块，
保留 @media 嵌套，输出可直接内联进插件的 CSS。"""
import re
from pathlib import Path

src = Path('/home/nhl/ai/java-project/deep9999/desktop/src/renderer/src/styles.css').read_text()
out = Path('/home/nhl/ai/java-project/deep9999-system/pi-extracted.css')

WANT = re.compile(r'\.pi-|\.editor-pane|\.project-info-pane|\.icon-btn|\.btn\b|\.btn\.|\.tab-badge')

# 顶层扫描：遇到 @media/@supports 递归整块保留（若内部命中），否则按规则块处理
def parse_rules(text):
    """yield (selector_or_atrule, full_block_text) 按顶层块。"""
    i = 0
    n = len(text)
    while i < n:
        # 跳空白与注释
        if text[i].isspace():
            i += 1
            continue
        if text.startswith('/*', i):
            j = text.find('*/', i + 2)
            i = (j + 2) if j >= 0 else n
            continue
        # 找块起始 '{'（配对到上一个 '}' 或起点）
        brace = text.find('{', i)
        if brace < 0:
            break
        # 头部从前一个 '}' 之后到 brace，简单取 i..brace
        head = text[i:brace].strip()
        # 深度配对
        depth = 0
        j = brace
        while j < n:
            if text[j] == '{':
                depth += 1
            elif text[j] == '}':
                depth -= 1
                if depth == 0:
                    break
            j += 1
        block = text[i:j + 1]
        yield head, block
        i = j + 1

kept = []
for head, block in parse_rules(src):
    # head 可能是 @media (...) 或多个选择器
    if WANT.search(head):
        kept.append(block.rstrip())
    elif head.startswith('@media') or head.startswith('@supports'):
        # 嵌套块：判断内部规则有没有命中
        inner = []
        for h2, b2 in parse_rules(block[block.find('{') + 1: block.rfind('}')]):
            if WANT.search(h2):
                inner.append(b2)
        if inner:
            pre = block[:block.find('{') + 1]
            kept.append(pre.rstrip() + '\n' + '\n'.join(inner) + '\n}')

result = '\n\n'.join(kept) + '\n'
out.write_text(result)
print(f'wrote {out} ({len(result)} chars, {len(kept)} blocks)')
