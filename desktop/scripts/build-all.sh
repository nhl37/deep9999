#!/usr/bin/env bash
# 一键产出发布包：编译 + 混淆 + electron-builder 打包。
#   Linux   -> linux AppImage + deb + windows zip
#   macOS   -> macos zip（x64 + arm64）
# 加 --all 再补上其余平台：Linux 上额外打 macos zip（未签名），macOS 上额外打 linux + windows。
# 产物统一落在 desktop/release/，形态由 electron-builder.yml 决定。
set -euo pipefail

DESKTOP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$DESKTOP_DIR"

ALL=0
for arg in "$@"; do
  case "$arg" in
    --all) ALL=1 ;;
    -h | --help)
      sed -n '2,5p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
      echo
      echo "用法: bash scripts/build-all.sh [--all]"
      echo "  --all  追加载当前系统之外的平台（本机为 Linux 时额外产 macos zip；macOS 时额外产 linux + windows）"
      exit 0
      ;;
    *)
      echo "未知参数: $arg（用 --help 查看用法）" >&2
      exit 1
      ;;
  esac
done

case "$(uname -s)" in
  Linux*) OS=linux ;;
  Darwin*) OS=macos ;;
  MINGW* | MSYS* | CYGWIN*) OS=windows ;;
  *)
    echo "不支持的系统: $(uname -s)" >&2
    exit 1
    ;;
esac

if [ ! -d node_modules ]; then
  echo "==> 未找到 node_modules，先安装依赖"
  if [ -f package-lock.json ]; then npm ci; else npm install; fi
fi

# 每轮单独调用 electron-builder：架构开关是全局的（--x64/--arm64 会作用到所有平台），
# 拆开才能既出 mac 双架构，又不把 win/linux 也拖成双架构。
PASSES=()
case "$OS" in
  linux)
    PASSES=("--linux --win")
    [ "$ALL" = 1 ] && PASSES+=("--mac --x64 --arm64")
    ;;
  macos)
    PASSES=("--mac --x64 --arm64")
    [ "$ALL" = 1 ] && PASSES+=("--linux --win")
    ;;
  windows)
    PASSES=("--win")
    ;;
esac

# 本机通常没有开发者证书：关掉自动查找，避免卡在钥匙串/签名环节。
export CSC_IDENTITY_AUTO_DISCOVERY=false

STAMP="$(mktemp)"
trap 'rm -f "$STAMP"' EXIT

echo "==> 1/2 编译 + 混淆主进程（electron-vite build + obfuscate）"
npm run build:obfuscate

echo "==> 2/2 打包"
for pass in "${PASSES[@]}"; do
  echo "--- electron-builder $pass"
  # shellcheck disable=SC2086
  npx electron-builder $pass --publish never
done

echo
echo "==> 本次新产物（$DESKTOP_DIR/release）："
FOUND=0
while IFS= read -r file; do
  FOUND=1
  ls -lh "$file" | awk '{ printf "  %s  %s\n", $9, $5 }'
done < <(find release -maxdepth 1 -type f -newer "$STAMP" | sort)
if [ "$FOUND" = 0 ]; then
  echo "  （没有新文件，检查上面的打包日志）"
fi
