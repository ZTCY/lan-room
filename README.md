# LAN Room

[繁體中文](README.zh-Hant.md) · [Download ZIP](https://github.com/ZTCY/lan-room/releases/latest) · [MIT](LICENSE)

Host a temporary chat room on one computer. People on the same network can scan a QR code or open an invite link to chat and exchange files in their browsers. The Windows x64 executable includes Node.js. No account, cloud service, build step or package installation is required.

![LAN Room showing a shared workshop file, direct messages and online members](docs/room-en.png)

## macOS · Apple Silicon and Intel

[Download LAN Room.app (ZIP)](https://github.com/ZTCY/lan-room/releases/download/v1.1.0/LanRoom-v1.1.0-macos-universal.zip) · [SHA-256](https://github.com/ZTCY/lan-room/releases/download/v1.1.0/LanRoom-v1.1.0-macos-universal.zip.sha256)

On macOS 13.5 or later, unzip and double-click **LAN Room.app**. The bundled runtime starts the room server and the app opens your default browser. Use **LAN Room** in the menu bar to reopen the page or end the room. No separate Node.js installation is needed.

This app has an ad-hoc signature only. It does not have an Apple Developer ID signature or notarization. Gatekeeper may block first launch. [Mac build and tests](tools/macos/README.md).

## Windows x64 · one-file download

[Download LanRoom-v1.1.0-windows-x64.exe](https://github.com/ZTCY/lan-room/releases/download/v1.1.0/LanRoom-v1.1.0-windows-x64.exe) · [SHA-256](https://github.com/ZTCY/lan-room/releases/download/v1.1.0/LanRoom-v1.1.0-windows-x64.exe.sha256)

Double-click the EXE and keep its console open. The host page opens in your default browser. If it does not, copy the first URL printed in the console. The EXE starts in LAN mode and picks a free port if 8788 is busy. Continue at step 2 below.

The executable is unsigned. Windows may show an unknown publisher warning. Compare the SHA-256 from PowerShell's `Get-FileHash` with the published checksum. For local-only mode, run the executable with `--local`. See [build instructions](tools/windows/README.md).

## Run from source

Use **Node.js 24** on the host. Extract the entire archive first.

| Host | Start on the LAN | Try on this computer only |
| --- | --- | --- |
| Windows | Double-click `Start-LAN.cmd` | Double-click `Start-Local.cmd` |
| macOS / Linux | `HOST=0.0.0.0 node server.mjs` | `node server.mjs` |

1. Keep the terminal open. Visit [localhost:8788/room](http://localhost:8788/room) **on the host**. Choose **English** on the sign-in screen if needed.
2. Enter a nickname and an optional four-digit PIN. A blank PIN means `0000`. Anyone with the link can then join with just a name.
3. Select **Create room**. Share the QR code or **Copy invite link** with guests on the same LAN. Send a custom PIN separately. Use the invite icon to reopen this panel.
4. Select a member to start a direct message. Drop a file into chat or use **+**. Enter sends, Shift+Enter adds a line break.

**Use a trusted network.** LAN mode listens on all IPv4 interfaces, including VPN adapters. Traffic uses plain HTTP. The server checks who can read a direct message or download its attachments, but the host has access to the data. Do not expose the port to the internet or use this for sensitive files.

## During a session

- The host can change the PIN without disconnecting members. The power button lets anyone leave. Only the host can end the room, after a second confirmation.
- Keep the same browser profile and host address to return as the same person. Cookies identify members. Different tabs in one profile share an identity. Switching between English and Traditional Chinese changes interface labels only.
- Uploads use 4 MiB chunks. Pause, resume or cancel from the transfer panel. Keep the tab open for automatic retries. Inactive partial uploads expire after about 30 minutes. Reloading or closing the page requires restarting the upload.
- Progress, speed and ETA are estimates. Download progress measures bytes sent by the server. Check the browser for final save status. Download resumption depends on browser support for HTTP ranges and continued file availability.

## What stays on the host?

| Resource | Lifetime and limits |
| --- | --- |
| Text | In memory, last 500 messages per conversation, up to 5,000 UTF-16 units each |
| Members | Up to 100 identities per session, including offline members |
| Attachments | One nonempty file per message, up to 1 GiB. The room shares a 2 GiB pool across public and private chats. |
| Temporary uploads | Up to 1 GiB extra while receiving files. Allow at least 3 GiB of free space. |

After a completed upload exceeds the pool limit, the server removes the oldest completed files until usage is at most 80%. Captions remain. Files also expire when their messages leave the 500-message history. **Clear cache** removes all shared and private attachments after confirmation, keeping text. The host can see the temporary directory in the invite panel.

Closing a browser tab leaves the server running. Ending the room or pressing Ctrl+C clears memory and attempts to remove the session's temporary directory. A crash may leave files behind. Downloaded copies remain on recipients' devices.

## Troubleshooting

- Guests must use the LAN link. On a guest device, localhost points back to the guest.
- If several addresses appear, choose the adapter on the guests' network. Check private-network firewall access and Wi-Fi client isolation. Use the actual IPv4 address, without a hostname alias or reverse proxy.
- If the port is busy, stop the previous host or set `PORT` before running `node server.mjs`. Use the port printed in the terminal.

## Development

Run `node --test` from the project root. See the [architecture and verification guide](docs/architecture.md) and [third-party license](THIRD_PARTY_NOTICES.md).
