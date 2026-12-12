"""把 pi-extracted.css 与 panel*.js 内联进 index.html 占位符，产出单文件插件页面。"""
from pathlib import Path

base = Path('/home/nhl/ai/java-project/deep9999-system')
html = (base / 'template.html').read_text()
css = (base / 'pi-extracted.css').read_text()
js = ';\n'.join((base / f).read_text() for f in ['panel.js', 'panel-render.js', 'panel-insight.js', 'panel-main.js'])

assert '/*__PI_CSS__*/' in html, 'CSS 占位符缺失'
assert '/*__PI_JS__*/' in html, 'JS 占位符缺失'
out = html.replace('/*__PI_CSS__*/', css).replace('/*__PI_JS__*/', js)
(base / 'index.html').write_text(out)
print(f'index.html built: {len(out)} chars')
