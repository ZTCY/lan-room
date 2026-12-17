import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { createServer } from 'node:net'
import { randomBytes } from 'node:crypto'
import { evictionCandidates, capacity, maxFileBytes } from '../retention.mjs'

test('global FIFO triggers above 2 GiB, evicting whole files to at most 80%', () => {
  const MiB = 1024 ** 2
  assert.equal(capacity, 2048 * MiB)
  assert.equal(maxFileBytes, 1024 * MiB)
  const list = [64, 384, 576, 1024].map((size) => ({ file: { size: size * MiB } }))
  assert.deepEqual([...evictionCandidates(list, capacity - 1, 1)], [])
  assert.deepEqual([...evictionCandidates(list, capacity, MiB)], list.slice(0, 2))
  assert.deepEqual([...evictionCandidates(list, capacity, maxFileBytes)], list)
})

async function startServer(t) {
  const host = '127.0.0.1'
  const probe = createServer().listen(0, host)
  await once(probe, 'listening')
  const port = probe.address().port
  await new Promise((resolve) => probe.close(resolve))
  const base = 'http://' + host + ':' + port
  const child = spawn(
    process.execPath,
    [fileURLToPath(new URL('../server.mjs', import.meta.url))],
    {
      env: { ...process.env, PORT: String(port), HOST: host },
      stdio: ['ignore', 'pipe', 'inherit'],
    },
  )
  const exited = once(child, 'exit')
  let cookie = ''
  async function send(path, body, headers = {}) {
    return fetch(base + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        origin: base,
        'x-room': '1',
        cookie,
        ...headers,
      },
      body: body === undefined || Buffer.isBuffer(body) ? body : JSON.stringify(body),
    })
  }
  t.after(async () => {
    if (child.exitCode !== null) return
    const timer = setTimeout(() => child.kill(), 2500)
    try {
      await send('/stop', { confirmed: true }).catch(() => {})
      await exited
    } finally {
      clearTimeout(timer)
    }
  })
  await Promise.race([
    once(child.stdout, 'data'),
    exited.then(() => {
      throw Error('Server exited')
    }),
  ])
  const response = await send('/create', { name: 'Host', pin: '0123' })
  assert.equal(response.status, 200)
  cookie = response.headers.get('set-cookie').split(';')[0]
  return send
}

test(
  'resume, deduplication, range reads, cache invalidation and cancellation',
  { timeout: 20000 },
  async (t) => {
    const send = await startServer(t)
    const key = randomBytes(16).toString('hex')
    const upload = (op, body = {}, offset = 0) =>
      send('/upload/' + op + '?key=' + key + '&offset=' + offset, body)
    const chunk = Buffer.alloc(4 * 1024 ** 2, 42)
    const meta = { size: chunk.length + 3, name: 'sample.dat', text: 'keep', to: '' }
    assert.equal((await upload('start', { ...meta, size: maxFileBytes + 1 })).status, 413)
    assert.equal((await upload('start', { ...meta, size: maxFileBytes })).status, 200)
    assert.equal((await upload('cancel')).status, 200)
    assert.equal((await upload('start', meta)).status, 200)
    assert.equal((await upload('start', { ...meta, name: 'other.dat' })).status, 409)
    assert.equal((await upload('finish')).status, 409)
    assert.equal((await upload('chunk', Buffer.alloc(1))).status, 400)
    assert.equal((await upload('chunk', chunk)).status, 200)
    assert.equal((await (await upload('start', meta)).json()).offset, chunk.length)
    assert.equal((await (await upload('chunk', Buffer.alloc(3), 0)).json()).offset, chunk.length)
    assert.equal((await upload('chunk', Buffer.from('end'), chunk.length)).status, 200)
    assert.equal((await upload('finish')).status, 200)
    assert.equal((await upload('finish')).status, 200)
    const cache = await (await send('/cache')).json()
    assert.equal(cache.count, 1)
    assert.equal(cache.bytes, meta.size)
    const reader = (await send('/events')).body.getReader()
    let payload = ''
    while (!payload.includes('\n\n')) payload += Buffer.from((await reader.read()).value)
    await reader.cancel()
    const messages = JSON.parse(payload.split('data: ')[1].split('\n')[0]).messages
    assert.equal(messages.length, 1)
    const file = '/file/' + messages[0].file.id
    const read = (range) => send(file, undefined, { range })
    const suffix = await read('bytes=-3')
    assert.equal(suffix.status, 206)
    assert.equal(await suffix.text(), 'end')
    assert.equal(await (await read('bytes=0-1')).text(), '**')
    const invalid = await read('bytes=' + meta.size + '-')
    assert.equal(invalid.status, 416)
    assert.equal(invalid.headers.get('content-range'), 'bytes */' + meta.size)
    assert.equal((await send('/cache', { version: cache.version, confirmed: true })).status, 200)
    assert.equal((await send(file)).status, 404)
  },
)
