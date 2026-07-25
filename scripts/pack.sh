#!/usr/bin/env bash
# OfferBuddy — Chrome Web Store 上传包打包脚本
# 用法：bash scripts/pack.sh → dist/offerbuddy-<version>.zip
# zip 根目录直接包含 manifest.json（商店硬性要求），只打包运行时文件。
set -euo pipefail
cd "$(dirname "$0")/.."

VERSION=$(python3 -c "import json; print(json.load(open('manifest.json'))['version'])")
OUT="dist/offerbuddy-${VERSION}.zip"
mkdir -p dist
rm -f "$OUT"

zip -r "$OUT" \
  manifest.json \
  background.js content.js resume-fab.js \
  popup.html popup.js options.html options.js styles.css \
  shared vendor assets \
  LICENSE README.md PRIVACY.md

echo "✓ $OUT"
unzip -l "$OUT" | head -8
