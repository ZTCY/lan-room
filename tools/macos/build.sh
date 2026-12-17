#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/../.."
build=$(mktemp -d)
app="$build/LAN Room.app"
bin="$app/Contents/MacOS"
res="$app/Contents/Resources"
mkdir -p "$res/public" "$bin" dist
version=$(node -p "require('./package.json').version")
for arch in arm64 x64; do
  file="node-v24.24.0-darwin-$arch"
  curl --fail --location --retry 3 "https://nodejs.org/dist/v24.24.0/$file.tar.gz" -o "$build/$file.tar.gz"
  hash=a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14
  if [[ "$arch" == x64 ]]; then hash=584e8ea7a28ae61bd74d550c23883026b6febf7c0def35588a0ff62128875272; fi
  echo "$hash  $build/$file.tar.gz" | shasum -a 256 -c -
  tar -xzf "$build/$file.tar.gz" -C "$build" "$file/bin/node" "$file/LICENSE"
  cp "$build/$file/LICENSE" "$res/Node-LICENSE.txt"
  cpu=$arch
  if [[ "$cpu" == x64 ]]; then cpu=x86_64; fi
  xcrun swiftc -swift-version 5 -O -target "$cpu-apple-macosx13.5" tools/macos/Launcher.swift -o "$build/host-$arch"
done
lipo -create "$build"/host-* -output "$bin/LANRoom"
lipo -create "$build"/node-*/bin/node -output "$bin/RoomServer"
chmod 755 "$bin/LANRoom" "$bin/RoomServer"
cp server.mjs retention.mjs qrcode.mjs LICENSE THIRD_PARTY_NOTICES.md "$res/"
cp public/index.html public/app.js public/style.css "$res/public/"
cat > "$app/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>LANRoom</string>
<key>CFBundleIdentifier</key><string>io.github.ztcy.lan-room</string>
<key>CFBundleName</key><string>LAN Room</string>
<key>CFBundleIconFile</key><string>Room.icns</string>
<key>CFBundleVersion</key><string>$version</string>
<key>CFBundleShortVersionString</key><string>$version</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>LSMinimumSystemVersion</key><string>13.5</string>
<key>LSUIElement</key><true/>
<key>NSLocalNetworkUsageDescription</key><string>Allow nearby devices on your network to join LAN Room and transfer files.</string>
</dict></plist>
PLIST
swift tools/macos/Icon.swift "$build/Room.iconset"
iconutil -c icns "$build/Room.iconset" -o "$res/Room.icns"
plutil -lint "$app/Contents/Info.plist"
codesign --force --sign - --timestamp=none "$bin/RoomServer"
codesign --force --sign - --timestamp=none "$app"
codesign --verify --strict --deep "$app"
zip="LanRoom-v$version-macos-universal.zip"
ditto -c -k --keepParent "$app" "dist/$zip"
(cd dist && shasum -a 256 "$zip" > "$zip.sha256")
