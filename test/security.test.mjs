import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import http from 'node:http'
import net from 'node:net'
import { fileURLToPath } from 'node:url'

async function room(t) {
  const ip = '127.0.0.1'
  const probe = net.createServer().listen(0, ip)
  await once(probe, 'listening')
  const port = probe.address().port
  await new Promise((resolve) => probe.close(resolve))
  const base = 'http://' + ip + ':' + port
  const child = spawn(
    process.execPath,
    [fileURLToPath(new URL('../server.mjs', import.meta.url))],
    {
      env: { ...process.env, HOST: ip, PORT: String(port) },
      stdio: ['ignore', 'pipe', 'inherit'],
    },
  )
  const ended = once(child, 'exit')
  let owner
  async function request(path, token, data, headers = {}) {
    return fetch(base + path, {
      method: data ? 'POST' : 'GET',
      headers: { 'X-Room': '1', Cookie: token || '', Origin: base, ...headers },
      body: data && JSON.stringify(data),
      signal: AbortSignal.timeout(5000),
    })
  }
  t.after(async () => {
    const timer = setTimeout(() => child.kill(), 2000)
    try {
      if (owner && child.exitCode === null) {
        await request('/stop', owner, { confirmed: true }).catch(() => {})
      } else child.kill()
      await ended
    } finally {
      clearTimeout(timer)
    }
  })
  await Promise.race([
    once(child.stdout, 'data'),
    ended.then(() => {
      throw new Error('Server exited before listening')
    }),
  ])
  async function enter(path, name) {
    const r = await request(path, null, { name, pin: '0421' })
    assert.equal(r.status, 200)
    return { cookie: r.headers.get('set-cookie').split(';')[0], id: (await r.json()).id }
  }
  owner = (await enter('/create', 'Host')).cookie
  async function snapshot(cookie) {
    const r = await request('/events', cookie)
    const reader = r.body.getReader()
    try {
      let data = ''
      const decoder = new TextDecoder()
      while (!data.includes('\n\n')) {
        const chunk = await reader.read()
        assert.ok(!chunk.done)
        data += decoder.decode(chunk.value, { stream: true })
      }
      return JSON.parse(data.split('\n')[1].slice(6)).messages
    } finally {
      await reader.cancel()
    }
  }
  return { base, owner, request, snapshot, enter }
}

test(
  'local ownership, same origin, private messages, and explicit leave',
  { timeout: 15000 },
  async (t) => {
    const { base, owner, request, snapshot, enter } = await room(t)
    const invalidHost = await new Promise((resolve, reject) => {
      http
        .get(base + '/state', { headers: { Host: 'other.invalid' } }, (r) => {
          r.resume()
          resolve(r.statusCode)
        })
        .on('error', reject)
    })
    assert.equal(invalidHost, 403)
    assert.equal((await request('/me')).status, 401)
    assert.equal(
      (await request('/join', null, { name: 'A', pin: '0421' }, { Origin: 'http://other.invalid' }))
        .status,
      403,
    )
    assert.equal(
      (await request('/join', null, { name: 'A', pin: '0421' }, { 'X-Room': '' })).status,
      403,
    )
    assert.equal((await request('/join', null, { name: 'A' })).status, 403)
    const a = await enter('/join', 'A')
    const b = await enter('/join', 'B')
    for (const path of ['/stop', '/cache', '/pin']) {
      assert.equal((await request(path, a.cookie, { confirmed: true, pin: '' })).status, 403)
    }
    assert.equal((await request('/stop', owner, {})).status, 400)
    assert.equal((await request('/me', a.cookie).then((r) => r.json())).storage, undefined)
    assert.equal((await request('/send?to=' + b.id, a.cookie, { text: 'hello' })).status, 200)
    assert.equal((await snapshot(owner)).length, 0)
    assert.equal((await snapshot(b.cookie))[0].text, 'hello')
    assert.equal((await request('/leave', a.cookie, {})).status, 200)
    assert.equal((await request('/events', a.cookie)).status, 401)
    assert.equal((await request('/join', a.cookie, { name: 'A' })).status, 403)
    assert.equal((await request('/join', a.cookie, { name: 'A', pin: '0421' })).status, 200)
    assert.equal((await snapshot(a.cookie))[0].text, 'hello')
    assert.equal((await request('/pin', owner, { pin: '12' })).status, 400)
    assert.equal((await request('/pin', owner, { pin: '' })).status, 200)
    assert.equal((await request('/join', null, { name: 'C' })).status, 200)
    for (let i = 0; i < 5; i++) {
      assert.equal((await request('/join', null, { name: 'D', pin: '4242' })).status, 403)
    }
    assert.equal((await request('/join', null, { name: 'D' })).status, 429)
  },
)
