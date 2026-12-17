# Architecture and verification

```mermaid
flowchart LR
    Browser[Browser] -->|HTTP requests| Server[Node.js server]
    Server -->|Server-sent events| Browser
    Server --> Sessions[Sessions and chat history in RAM]
    Server --> Files[Temporary files on host]
    Server --> QR[Local QR encoder]
```

One Node process owns one room. The browser loads static assets from `public/`. The server serves an explicit asset list. The temporary directory sits outside that list.

- **Identity.** Only a loopback client using localhost or 127.0.0.1 can create the room. A session cookie identifies a browser. A PIN controls admission and has no effect on encryption. The server checks room ownership and filters private history, live events and downloads.
- **Uploads.** The sender supplies a random transfer key. The server binds the key to a session and file metadata. Only a complete chunk advances the offset. Retrying a completed transfer does not publish another message. A staged upload consumes reserved space until completion, cancellation or expiry.
- **Retention.** The insertion order of the attachment map records completion order. `retention.mjs` selects whole files for eviction when incoming bytes push the pool over capacity. The server sends expiry events to recipients of affected messages.
- **Downloads.** The server checks membership and message visibility before opening the file. Byte ranges allow a browser to request part of a file. Progress events report server-side bytes.

## Test from the root folder

```sh
node --check public/app.js
node --test
```

The tests use Node's built-in test runner, isolated loopback servers and temporary data. They cover ownership, origin checks, private access, PIN attempts, leaving and rejoining, chunk retries, cancellation, range reads, cleanup and FIFO limits.

## Browser smoke test

1. Start locally. Create a room and join from a separate browser profile. A second tab in the same profile shares the original identity.
2. Send a public file, then a private file. Try the private link in a third profile. It should be inaccessible.
3. Start an upload larger than 8 MiB. Pause after a chunk, change the interface language and resume. Compare the downloaded file's SHA-256 with the original.
4. Clear attachments as the host. Check that captions remain and old download links stop working. Leave and return as the host, then confirm ending the room.
5. For a LAN check, use a trusted network and a second device. Verify the QR code and copied invite link lead to the same address.
