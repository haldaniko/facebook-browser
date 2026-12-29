#!/usr/bin/env bash
set -euo pipefail
shopt -s nullglob

arch=${1:?Expected Electron architecture (arm64 or x64)}
distribution=${2:-false}
case "$arch" in
  arm64) native_arch=arm64 ;;
  x64) native_arch=x86_64 ;;
  *) echo "Unsupported architecture: $arch" >&2; exit 1 ;;
esac
mode=${3:-native}
case "$mode" in
  native)
    [[ $(uname -m) == "$native_arch" ]] || { echo 'Runner architecture mismatch' >&2; exit 1; }
    ;;
  cross-test)
    [[ "$distribution" == false && "$arch" == arm64 && $(uname -m) == x86_64 ]] || {
      echo 'Cross-test is limited to ad-hoc ARM64 packages on Intel runners' >&2
      exit 1
    }
    ;;
  *) echo "Unsupported verification mode: $mode" >&2; exit 1 ;;
esac

dmgs=(dist/*-macOS-"$arch".dmg)
[[ ${#dmgs[@]} -eq 1 ]] || { echo 'Expected exactly one DMG for this architecture' >&2; exit 1; }
dmg=${dmgs[0]}
hdiutil verify "$dmg"

scratch=$(mktemp -d "${TMPDIR:-/tmp}/protarget-check.XXXXXX")
mount="$scratch/mount"
mkdir -p "$mount" "$scratch/Applications" "$scratch/profile"
mounted=false
pid=''
cleanup() {
  if [[ -n "$pid" ]]; then
    kill "$pid" 2>/dev/null || true
    wait "$pid" 2>/dev/null || true
  fi
  if [[ "$mounted" == true ]]; then
    if ! hdiutil detach "$mount" -quiet; then
      echo "Could not detach test mount: $mount" >&2
      return
    fi
  fi
  rm -rf -- "$scratch"
}
trap cleanup EXIT

hdiutil attach "$dmg" -readonly -nobrowse -mountpoint "$mount" -quiet
mounted=true
apps=("$mount"/*.app)
[[ ${#apps[@]} -eq 1 ]] || { echo 'Expected one application inside DMG' >&2; exit 1; }
app="$scratch/Applications/$(basename "${apps[0]}")"
ditto "${apps[0]}" "$app"
hdiutil detach "$mount" -quiet
mounted=false

executable=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleExecutable' "$app/Contents/Info.plist")
binary="$app/Contents/MacOS/$executable"
[[ -x "$binary" ]] || { echo 'Packaged executable missing or not executable' >&2; exit 1; }
lipo "$binary" -verify_arch "$native_arch"
codesign --verify --deep --strict --verbose=2 "$app"
codesign --display --verbose=4 "$app"

if [[ "$distribution" == true ]]; then
  xcrun stapler validate "$app"
  if command -v syspolicy_check >/dev/null 2>&1; then
    syspolicy_check distribution "$app"
  else
    spctl --assess --type execute --verbose=4 "$app"
  fi
fi

if [[ "$mode" == cross-test ]]; then
  (cd dist && shasum -a 256 "$(basename "$dmg")" > "$(basename "$dmg").sha256")
  echo "::warning::ARM64 cross-test artifact: DMG, signature, and architecture verified, but native launch is NOT verified."
  exit 0
fi

# Launch the exact app copied from the installer with an empty isolated profile.
# No live Facebook accounts or existing browser data are involved.
"$binary" --user-data-dir="$scratch/profile" >"$scratch/launch.log" 2>&1 &
pid=$!
for ((i=1; i<=12; i++)); do
  sleep 1
  if ! kill -0 "$pid" 2>/dev/null; then
    cat "$scratch/launch.log"
    echo 'Packaged app exited during the launch test' >&2
    exit 1
  fi
done
cat "$scratch/launch.log"
echo "Launch smoke test passed ($native_arch)"
(cd dist && shasum -a 256 "$(basename "$dmg")" > "$(basename "$dmg").sha256")
