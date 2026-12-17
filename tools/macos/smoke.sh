#!/bin/bash
set -euo pipefail
testdir=$(mktemp -d)
ditto -x -k dist/*-macos-universal.zip "$testdir"
app="$testdir/LAN Room.app"
codesign --verify --deep --strict "$app"
for file in "$app"/Contents/MacOS/*; do
  lipo -verify_arch x86_64 arm64 "$file"
  xcrun vtool -show-build "$file" | grep minos
done
cd "$testdir"
PATH=/usr/bin:/bin "$app/Contents/MacOS/RoomServer" --version
open -n "$app" --args --smoke-test
base=http://127.0.0.1:8788
curl -fsS --retry-connrefused --retry 5 --retry-delay 1 "$base/room" -o page
grep -q 'LAN Room' page
post() { curl -fsS -H 'X-Room: 1' -b "$1" -c "$1" -d "$3" "$base/$2"; }
post host create '{"name":"Host"}'
post guest join '{"name":"Guest"}'
post guest send '{"text":"hi"}'
curl -fsS -b host "$base/me" | grep -q '"owner":true'
post host stop '{"confirmed":true}'
sleep 2
if curl -fs "$base/room"; then exit 1; fi
echo 'PASS app launch, room creation, guest join, chat and shutdown'
