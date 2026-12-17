# LAN Room for macOS

The universal app runs a native AppKit menu bar launcher and a bundled Node.js runtime. Both executable files contain arm64 and x86_64 slices. The launcher starts the host on all IPv4 interfaces, opens the browser after the server reports its address and exits when the room ends. If port 8788 is busy, it retries with an OS-selected port.

## Build

On macOS with Xcode command line tools and Node.js 24 installed for development, run from the project root:

```sh
node --test
bash tools/macos/build.sh
bash tools/macos/smoke.sh
```

The build verifies both Node.js archives against pinned SHA-256 checksums before combining them with lipo. The app includes runtime and third-party license notices. The distribution ZIP is created with ditto to preserve the bundle structure and executable permissions.

The smoke test extracts the ZIP, verifies both executables and the bundle signature, then launches the app through Launch Services with browser opening suppressed. Use a free port 8788 on the test Mac. The test starts a temporary room, joins as a second member, sends a message and ends the room.

## Distribution

The bundle is ad-hoc signed. It has no Apple Developer ID signature or notarization. Gatekeeper may block a downloaded build. The SHA-256 file checks download integrity. It does not authenticate a publisher.
