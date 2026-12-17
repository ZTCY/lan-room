# Windows x64 build

The standalone executable contains the server, browser assets, QR encoder and Node.js runtime. Keep the console open during the session.

| Option | Effect |
| --- | --- |
| No options | Listen on all IPv4 interfaces and open the host page in the default browser |
| `--local` | Bind only to 127.0.0.1 |
| `--no-browser` | Print the URL without opening a browser |
| `--version` | Print app and runtime versions, then exit |
| `--licenses` | Print application, QR and runtime notices, then exit |

## Build from the repository root

Use Windows x64, Node.js 24 with npm and the Windows SDK signing tools. For a custom SDK location, set SIGNTOOL to the path to signtool.exe.

```powershell
npm ci --prefix tools/windows --ignore-scripts
node tools/windows/build.mjs
```

The build requires the npm registry and the Node.js license on GitHub. The script verifies the upstream runtime signature and license hash, then creates a new unsigned Node single-executable application. Only the copy in dist is modified. Distribute the EXE and its matching .sha256 file. When upgrading Node, review and update the runtime, lockfile and license digest together.

## Smoke test

Copy only the EXE into an empty directory. Start it with `--local --no-browser` and open the printed URL. Create a room, send a file and end the room. Repeat with default options on a trusted network to check LAN access.
