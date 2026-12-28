#!/usr/bin/env bash
# Renders the icon files from icon.svg and icon-small.svg.
# Needs rsvg-convert, ImageMagick and Python 3 (Ubuntu: librsvg2-bin imagemagick python3).
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT

render() { # size output
  local source=icon.svg; [ "$1" -le 32 ] && source=icon-small.svg
  rsvg-convert -w "$1" -h "$1" "$here/$source" -o "$2"
}

# Linux, and the 1024 px master
mkdir -p "$here/icons"
for size in 16 24 32 48 64 128 256 512; do render $size "$here/icons/${size}x${size}.png"; done
render 1024 "$here/icon.png"

# Windows
( cd "$here/icons" && convert 16x16.png 24x24.png 32x32.png 48x48.png 64x64.png 128x128.png 256x256.png "$here/icon.ico" )

# macOS: the tile is 824 of 1024 with empty space around it, as in Apple's template
for size in 32 64 128 256 512 1024; do
  source=icon.svg; [ $size -le 32 ] && source=icon-small.svg
  body=$(( (size * 824 / 1024) / 2 * 2 ))
  rsvg-convert -w $body -h $body "$here/$source" -o "$tmp/body.png"
  convert -size ${size}x${size} xc:none "$tmp/body.png" -gravity center -composite -define png:color-type=6 "$tmp/$size.png"
done
python3 -I - "$tmp" "$here/icon.icns" <<'PY'
import struct, sys
folder, out = sys.argv[1:]
kinds = [('ic11', 32), ('ic12', 64), ('ic07', 128), ('ic13', 256), ('ic08', 256), ('ic14', 512), ('ic09', 512), ('ic10', 1024)]
body = b''
for kind, size in kinds:
    data = open(f'{folder}/{size}.png', 'rb').read()
    body += kind.encode() + struct.pack('>I', len(data) + 8) + data
open(out, 'wb').write(b'icns' + struct.pack('>I', len(body) + 8) + body)
PY
