"""生成 Deep9999 桌面图标（D9 品牌块）。

用法：
    python3 scripts/make-icon.py

输出：
    build/icon.png     1024x1024，窗口/任务栏图标与 mac icns 用
    build/icon.ico     多尺寸 Windows 图标（16 ~ 256）
    build/icons/*.png  多尺寸图标集，electron-builder 的 linux.icon 直接指向它
"""

from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
BUILD = ROOT / "build"
ICONS = BUILD / "icons"
FONT = Path("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf")

SIZE = 1024
SS = 4  # 超采样倍数，保证圆角与文字边缘干净
# 品牌块底色：与界面 .brand-mark / .welcome-logo 同一个深灰，浅色深色主题都不变。
# 改这里必须同步 styles.css 的同名色值，否则桌面图标又和界面 logo 对不上。
BRAND = (63, 65, 71)  # #3f4147
RADIUS_RATIO = 0.225
# electron-builder 的 linux.icon 指向 build/icons：尺寸必须齐，缺一个它就会自己再转一遍
ICON_SIZES = (16, 24, 32, 48, 64, 128, 256, 512, 1024)


def rounded_mask(size: int, radius: int) -> Image.Image:
    mask = Image.new("L", (size, size), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, size - 1, size - 1), radius=radius, fill=255)
    return mask


def draw_text(canvas: Image.Image, size: int) -> None:
    font = ImageFont.truetype(str(FONT), int(size * 0.42))
    draw = ImageDraw.Draw(canvas)
    # 轻微收紧字距，视觉上更像一个整体 logo
    text = "D9"
    tracking = -int(size * 0.012)
    widths = [draw.textlength(ch, font=font) for ch in text]
    total = sum(widths) + tracking * (len(text) - 1)
    x = (size - total) / 2
    ascent, descent = font.getmetrics()
    y = (size - (ascent + descent)) / 2
    for ch, width in zip(text, widths):
        draw.text((x, y), ch, font=font, fill=(255, 255, 255, 255))
        x += width + tracking


def main() -> None:
    BUILD.mkdir(parents=True, exist_ok=True)
    ICONS.mkdir(parents=True, exist_ok=True)
    big = SIZE * SS
    canvas = Image.new("RGBA", (big, big), (0, 0, 0, 0))
    # 纯色块 + 圆角蒙版：不用渐变，和界面里的 brand-mark 保持同一种平涂质感
    layer = Image.new("RGBA", (big, big), (*BRAND, 255))
    layer.putalpha(rounded_mask(big, int(big * RADIUS_RATIO)))
    canvas.alpha_composite(layer)
    draw_text(canvas, big)
    icon = canvas.resize((SIZE, SIZE), Image.LANCZOS)

    png_path = BUILD / "icon.png"
    icon.save(png_path, "PNG")

    ico_path = BUILD / "icon.ico"
    icon.save(
        ico_path,
        "ICO",
        sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)],
    )

    for edge in ICON_SIZES:
        size_icon = icon if edge == SIZE else icon.resize((edge, edge), Image.LANCZOS)
        size_icon.save(ICONS / f"{edge}x{edge}.png", "PNG")

    print(f"wrote {png_path} ({png_path.stat().st_size} bytes)")
    print(f"wrote {ico_path} ({ico_path.stat().st_size} bytes)")
    print(f"wrote {len(ICON_SIZES)} sizes into {ICONS}")


if __name__ == "__main__":
    main()
