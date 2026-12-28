#!/usr/bin/env bash
# Builds the packages for all three systems on one x64 Linux machine and checks what came out.
#
#   build/package-from-linux.sh [output folder] [linux|win|mac ...]     (default: ../dist-out, all three)
#
# Works on a copy, so the tree can be edited meanwhile. Needs node, npm, curl, zip, unzip and xvfb,
# and for Windows a wine that runs 32-bit programs, because making the uninstaller means starting one:
#   dpkg --add-architecture i386 && apt-get update && apt-get install wine wine32:i386
# (The wine 11 bundle that electron-builder can download lacks its Windows files on Linux.) macOS apps come out as zips with an ad hoc signature, made by rcodesign.
# A disk image and a real Apple or Windows signature need the release workflow.
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
out="$(mkdir -p "${1:-$root/../dist-out}" && cd "${1:-$root/../dist-out}" && pwd)"
shift || true
systems=("$@"); [ ${#systems[@]} -gt 0 ] || systems=(linux win mac)
cache="${XDG_CACHE_HOME:-$HOME/.cache}/background-generator-build"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
mkdir -p "$cache"

RCODESIGN_VERSION=0.29.0
RCODESIGN_SHA256=dbe85cedd8ee4217b64e9a0e4c2aef92ab8bcaaa41f20bde99781ff02e600002

# ---- a copy of the tree
mkdir "$work/app"
tar -C "$root" --exclude=./.git --exclude=./dist --exclude=./node_modules -cf - . | tar -C "$work/app" -xf -
# A real folder, not a link to it: electron-builder leaves out indirect dependencies when it is a link.
cp -al "$root/node_modules" "$work/app/node_modules" 2>/dev/null || { rm -rf "$work/app/node_modules"; cp -a "$root/node_modules" "$work/app/node_modules"; }
[ -f "$work/app/src/main.js" ] || {
  echo "note: src/main.js does not exist yet, packing a placeholder"
  cat > "$work/app/src/main.js" <<'JS'
import { app, BrowserWindow } from 'electron'
app.whenReady().then(() => { new BrowserWindow().loadURL('data:text/plain,placeholder') })
JS
}
version="$(node -p "require('$root/package.json').version")"

run_with=(env)
builder() { # name, electron-builder arguments
  local name=$1; shift
  ( cd "$work/app" && "${run_with[@]}" npx --no-install electron-builder --publish never -c.toolsets.nsis=1.2.1 -c.directories.output="$work/$name" "$@" ) \
    > "$out/$name.log" 2>&1 || { tail -40 "$out/$name.log" >&2; echo "FAILED: $name, see $out/$name.log" >&2; return 1; }
}

rcodesign() {
  local name="apple-codesign-$RCODESIGN_VERSION-x86_64-unknown-linux-musl" bin="$cache/rcodesign-$RCODESIGN_VERSION"
  if [ ! -x "$bin" ]; then
    curl -sSfL -o "$work/rcodesign.tgz" \
      "https://github.com/indygreg/apple-platform-rs/releases/download/apple-codesign%2F$RCODESIGN_VERSION/$name.tar.gz"
    echo "$RCODESIGN_SHA256  $work/rcodesign.tgz" | sha256sum -c --quiet
    tar -C "$work" -xzf "$work/rcodesign.tgz"
    install "$work/$name/rcodesign" "$bin"
  fi
  "$bin" "$@"
}

check_fuses() { # app folder or executable
  local report; report="$(cd "$root" && npx --no-install electron-fuses read --app "$1")"
  for expected in 'RunAsNode is Disabled' 'EnableNodeOptionsEnvironmentVariable is Disabled' \
    'EnableNodeCliInspectArguments is Disabled' 'EnableEmbeddedAsarIntegrityValidation is Enabled' 'OnlyLoadAppFromAsar is Enabled'; do
    grep -q "$expected" <<< "$report" || { echo "wrong fuse in $1: wanted $expected" >&2; echo "$report" >&2; return 1; }
  done
}

check_contents() { # app.asar
  local list; list="$(cd "$root" && npx --no-install asar list "$1")"
  local wanted_modules; wanted_modules="$(cd "$root" && npm ls --omit=dev --all --parseable | tail -n +2 | sed "s|^$root||; s|\$|/package.json|")"
  for wanted in /package.json /src/main.js $wanted_modules; do
    grep -qx "$wanted" <<< "$list" || { echo "$1 lacks $wanted" >&2; return 1; }
  done
  # Everything of ours, except the mock, must be there.
  ( cd "$work/app" && find src -type f ! -path src/ui/mock.js ! -name '*.md' ) | while read -r file; do
    grep -qxF "/$file" <<< "$list" || { echo "$1 lacks /$file" >&2; return 1; }
  done
  if grep -E '^/(test|build|dist)(/|$)|/mock\.js$|^/node_modules/(electron|electron-builder|playwright-core)(/|$)|CONTRACT' <<< "$list"; then
    echo "$1 holds files that do not belong there" >&2; return 1
  fi
}

build_linux() {
  rm -f "$out"/BackgroundGenerator-*-linux-*
  builder linux --linux
  check_fuses "$work/linux/linux-unpacked/background-generator"
  check_contents "$work/linux/linux-unpacked/resources/app.asar"
  if command -v xvfb-run > /dev/null; then
    # Start the packed app and see that it is still running after a few seconds.
    local flags=(); [ "$(id -u)" != 0 ] || flags=(--no-sandbox)
    local code=0
    XDG_CONFIG_HOME="$work/config" timeout 8 xvfb-run -a "$work/linux/linux-unpacked/background-generator" "${flags[@]}" \
      > "$out/linux-start.log" 2>&1 || code=$?
    [ $code = 124 ] || { cat "$out/linux-start.log" >&2; echo "the packed Linux app stopped by itself with code $code" >&2; return 1; }
    ! grep -iE 'uncaught|cannot find|ERR_' "$out/linux-start.log" >&2 || return 1
  fi
  mv "$work"/linux/*.{AppImage,deb} "$out/"
}

build_win() {
  rm -f "$out"/BackgroundGenerator-*-win-*
  # Wine 9 crashes at start when an environment variable is very long, so it gets a short list of them.
  run_with=(env -i WINEPREFIX="$work/wine" WINEDEBUG=-all "WINEDLLOVERRIDES=mscoree=d;mshtml=d;winemenubuilder.exe=d")
  local name
  for name in PATH HOME LANG XDG_CACHE_HOME HTTPS_PROXY https_proxy NO_PROXY no_proxy NODE_EXTRA_CA_CERTS SSL_CERT_FILE \
    ELECTRON_MIRROR ELECTRON_BUILDER_BINARIES_MIRROR WIN_CSC_LINK WIN_CSC_KEY_PASSWORD; do
    [ -z "${!name:-}" ] || run_with+=("$name=${!name}")
  done
  # Set wine up first, so that the two installers do not both try to at once.
  "${run_with[@]}" timeout 180 wine wineboot --init > "$out/wine.log" 2>&1 || { cat "$out/wine.log" >&2; return 1; }
  builder win --win
  "${run_with[@]}" wineserver -k || true
  local dir; for dir in win-unpacked win-arm64-unpacked; do
    check_fuses "$work/win/$dir/Background Generator.exe"
    check_contents "$work/win/$dir/resources/app.asar"
  done
  mv "$work"/win/BackgroundGenerator-*.exe "$out/"
}

build_mac() {
  rm -f "$out"/BackgroundGenerator-*-mac-*
  builder mac --mac dir --arm64 --x64
  local arch dir app zip
  for arch in arm64 x64; do
    dir="$work/mac/mac"; [ $arch = x64 ] || dir="$work/mac/mac-arm64"
    app="$dir/Background Generator.app"
    rcodesign sign --entitlements-xml-file "$root/build/entitlements.mac.plist" "$app" >> "$out/mac.log" 2>&1
    check_fuses "$app"
    check_contents "$app/Contents/Resources/app.asar"
    zip="$out/BackgroundGenerator-$version-mac-$arch.zip"
    rm -f "$zip"
    ( cd "$dir" && zip -qry -9 "$zip" "Background Generator.app" ) # -y keeps the frameworks' symbolic links
    # The signature covers the symlinks, so check a copy that went through the zip.
    mkdir "$work/unzipped-$arch" && unzip -q "$zip" -d "$work/unzipped-$arch"
    diff -r --no-dereference "$app" "$work/unzipped-$arch/Background Generator.app"
    find "$work/unzipped-$arch" -type l | grep -q . || { echo "the $arch zip lost its symbolic links" >&2; return 1; }
    python3 -I "$root/build/check-mac-signature.py" "$work/unzipped-$arch/Background Generator.app"
  done
}

pids=()
for system in "${systems[@]}"; do ( "build_$system"; echo "built: $system" ) & pids+=($!); done
status=0
for pid in "${pids[@]}"; do wait "$pid" || status=1; done
ls -lh "$out" | awk 'NR > 1 && $NF !~ /\.log$/ { print $5, $NF }'
( cd "$out" && find . -maxdepth 1 -name 'BackgroundGenerator-*' -printf '%f\n' | sort | xargs -r sha256sum > SHA256SUMS )
exit $status
