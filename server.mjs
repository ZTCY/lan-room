import http from 'node:http'
import { isSea, getAsset } from 'node:sea'
import { spawn } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import { Transform } from 'node:stream'
import readline from 'node:readline'
import { maxFileBytes as max, evictionCandidates } from './retention.mjs'

import qrcode from './qrcode.mjs'
const standalone = isSea()
const options = new Set(process.argv.slice(1))
if (standalone && (options.has('--licenses') || options.has('--version'))) {
  console.log(getAsset(options.has('--licenses') ? 'licenses' : 'version', 'utf8'))
  process.exit(0)
}
let port = standalone ? 8788 : Number(process.env.PORT || 8788)
const host = standalone
  ? options.has('--local') ? '127.0.0.1' : '0.0.0.0'
  : process.env.HOST || '127.0.0.1'
let pin = null,
  owner = null
function roomPin(value = '') {
  if (value === '') return '0000'
  check(typeof value === 'string' && /^[0-9]{4}$/.test(value), '請輸入 4 位數字或留空')
  return value
}
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'lanroom-'))
const members = new Map(),
  sessions = new Map(),
  files = new Map(),
  chats = new Map(),
  attempts = new Map()
let staging = 0
// A client may receive the last byte before the file handle closes on Windows.
const downloadWaiters = new Set()
function waitForDownloadClose() {
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timeout)
      downloadWaiters.delete(finish)
      resolve()
    }
    const timeout = setTimeout(finish, 500)
    downloadWaiters.add(finish)
  })
}
let downloads = 0,
  cleaning = false,
  cacheVersion = 0
let used = 0,
  active = 0,
  sequence = 0
const assets = new Map(
  ['index.html', 'app.js', 'style.css'].map((f) => [
    '/' + f,
    standalone ? Buffer.from(getAsset(f)) : fs.readFileSync(new URL('./public/' + f, import.meta.url)),
  ]),
)
const addresses = () =>
  host === '0.0.0.0'
    ? Object.values(os.networkInterfaces())
        .flat()
        .filter((a) => a.family === 'IPv4' && !a.internal)
        .map((a) => 'http://' + a.address + ':' + port + '/room')
    : []
function check(ok, message, status = 400) {
  if (!ok) throw Object.assign(new Error(message), { status })
}
function json(res, data, status = 200) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(data))
}
async function body(req) {
  const chunks = []
  let size = 0
  for await (const b of req) {
    size += b.length
    check(size <= 65536, '內容太長', 413)
    chunks.push(b)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString()) || {}
  } catch {
    check(false, '格式不正確')
  }
}
const profile = (u) => ({ id: u.id, name: u.name, online: !!u.streams.size })
const visible = (m, u) => !m.to || m.from === u.id || m.to === u.id
function push(s, type, data) {
  s.write('event: ' + type + '\ndata: ' + JSON.stringify(data) + '\n\n')
}
function emit(type, data) {
  for (const u of members.values()) {
    if ((type === 'message' || type === 'expired') && !visible(data, u)) continue
    for (const s of u.streams) push(s, type, data)
  }
}
function expire(m, reason) {
  if (!m.file || !files.has(m.file.id)) return 0
  const { id, size } = m.file
  try {
    fs.unlinkSync(path.join(folder, id))
  } catch (err) {
    if (err.code !== 'ENOENT') throw err
  }
  files.delete(id)
  cacheVersion++
  used -= size
  m.file = null
  m.expired = reason
  if (reason) emit('expired', { from: m.from, to: m.to, id: m.id, reason })
  return size
}
function discard(m) {
  try {
    expire(m, null)
  } catch {
    console.error('附件刪除失敗，請使用清理緩存重試')
  }
}
// Commit in upload completion order. Never evict for a partial upload.
function commitFile(m) {
  const { size, id } = m.file
  try {
    for (const oldest of evictionCandidates(files.values(), used, size)) {
      expire(oldest, 'fifo')
    }
  } catch {
    fs.rm(path.join(folder, id), { force: true }, () => {})
    check(false, '無法清理最舊附件，請稍後再試', 507)
  }
  files.set(id, m)
  used += size
  cacheVersion++
}
function clearRoom() {
  for (const m of chats.get('room') || []) discard(m)
  chats.delete('room')
  emit('clear', {})
}
function rateLimit(u) {
  u.times = u.times.filter((t) => Date.now() - t < 10000)
  check(u.times.length < 30, '傳送太快，請稍候', 429)
  u.times.push(Date.now())
}
async function upload(req, u) {
  const name = decodeURIComponent(req.headers['x-filename'] || '')
    .replace(/[\\/<>:"|?*\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, '_')
    .trim()
  const size = Number(req.headers['content-length'])
  check(name && name.length <= 255, '檔名不正確')
  check(size > 0 && size <= max, '附件須介於 1 byte 和 1 GiB 之間', 413)
  check(!cleaning, '房主正在清理附件，請稍後再試', 409)
  check(!u.busy && !u.part && active < 8, '其他附件傳送中，請稍候', 429)
  check(staging + size <= max, '其他檔案上傳中，請稍後再試', 429)
  staging += size
  active++
  u.busy = true
  const id = randomUUID(),
    dest = path.join(folder, id)
  let bytes = 0
  try {
    await pipeline(
      req,
      new Transform({
        transform(b, _, cb) {
          bytes += b.length
          cb(bytes > size ? new Error('size') : null, b)
        },
      }),
      fs.createWriteStream(dest, { flags: 'wx', mode: 0o600 }),
    )
    check(bytes === size, '傳輸中斷')
    return { id, name, size }
  } catch {
    fs.rm(dest, { force: true }, () => {})
    check(false, '無法儲存附件', 500)
  } finally {
    staging -= size
    active--
    u.busy = false
  }
}
const chunkSize = 4 * 1024 ** 2,
  retention = 30 * 60000
function publish(u, to, text, file) {
  if (u.away) {
    if (file) fs.rm(path.join(folder, file.id), { force: true }, () => {})
    check(false, '請重新加入', 401)
  }
  const m = { id: ++sequence, from: u.id, to, text, file, time: Date.now() }
  if (file) commitFile(m)
  const key = to ? [to, u.id].sort().join(':') : 'room'
  const list = chats.get(key) || []
  list.push(m)
  chats.set(key, list)
  if (list.length > 500) discard(list.shift())
  emit('message', m)
  return m.id
}
function dropPart(u) {
  const t = u.part
  if (!t) return
  if (t.writing) {
    t.cancelled = true
    t.writing.destroy()
    return
  }
  fs.rmSync(t.path, { force: true })
  staging -= t.size
  u.part = null
}
setInterval(() => {
  for (const u of members.values()) {
    if (u.part && !u.part.writing && Date.now() - u.part.at > retention) {
      try {
        dropPart(u)
      } catch {}
    }
    for (const [key, at] of u.done || []) if (Date.now() - at > retention) u.done.delete(key)
  }
}, 30000).unref()
async function receivePart(req, res, url, u) {
  const key = url.searchParams.get('key'),
    op = url.pathname.slice(8)
  check(/^[0-9a-f]{32}$/.test(key || ''), 'Invalid transfer ID')
  const meta = op === 'start' ? await body(req) : null
  u.done ??= new Map()
  if (u.done.has(key)) return json(res, { done: true })
  let t = u.part
  if (op === 'cancel') {
    if (t?.key === key) dropPart(u)
    return json(res, { ok: true })
  }
  if (op === 'start' && t?.key !== key) {
    const { name, size, to, text } = meta
    check(!t && !u.busy, '已有未完成的上傳', 409)
    rateLimit(u)
    check(
      typeof name === 'string' && name.trim() && name.length <= 255 && name.isWellFormed(),
      '檔名不正確',
    )
    check(
      Number.isSafeInteger(size) && size > 0 && size <= max,
      '附件須介於 1 byte 和 1 GiB 之間',
      413,
    )
    check(typeof text === 'string' && text.length <= 5000, '內容太長')
    check(to === '' || (members.has(to) && to !== u.id), '找不到收件人')
    check(staging + size <= max, '其他檔案上傳中，請稍後再試', 429)
    check(!u.away, '請重新加入', 401)
    const id = randomUUID(),
      dest = path.join(folder, id)
    fs.writeFileSync(dest, '', { flag: 'wx', mode: 0o600 })
    staging += size
    t = u.part = {
      key,
      id,
      path: dest,
      originalName: name,
      name: name.replace(/[\\/<>:"|?*\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, '_'),
      size,
      to,
      text,
      offset: 0,
    }
  }
  check(t && t.key === key, '上傳已過期，請重新傳送', 410)
  if (meta)
    check(
      meta.name === t.originalName &&
        meta.size === t.size &&
        meta.text === t.text &&
        meta.to === t.to,
      '格式不正確',
      409,
    )
  t.at = Date.now()
  if (op === 'start') return json(res, { offset: t.offset })
  check(!t.writing, '正在寫入', 423)
  if (op === 'finish') {
    check(t.offset === t.size, '傳輸中斷', 409)
    u.part = null
    staging -= t.size
    publish(u, t.to, t.text, { id: t.id, name: t.name, size: t.size })
    u.done.set(key, Date.now())
    return json(res, { done: true })
  }
  check(op === 'chunk', 'Invalid operation')
  const offset = Number(url.searchParams.get('offset'))
  if (offset !== t.offset) return json(res, { offset: t.offset })
  const length = Math.min(chunkSize, t.size - offset)
  check(length > 0 && Number(req.headers['content-length']) === length, 'Invalid chunk size')
  check(active < 8, '其他附件傳送中，請稍候', 429)
  t.writing = req
  active++
  try {
    let bytes = 0
    await pipeline(
      req,
      new Transform({
        transform(b, _, cb) {
          bytes += b.length
          cb(bytes > length ? new Error('size') : null, b)
        },
      }),
      fs.createWriteStream(t.path, { flags: 'r+', start: offset }),
    )
    check(bytes === length, '傳輸中斷')
    t.offset += bytes
    t.at = Date.now()
    return json(res, { offset: t.offset })
  } finally {
    t.writing = false
    active--
    if (u.part === t && (t.cancelled || u.away)) dropPart(u)
  }
}

async function handle(req, res) {
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'",
  )
  res.setHeader('Referrer-Policy', 'no-referrer')
  const url = new URL(req.url, 'http://localhost'),
    p = url.pathname
  const post = req.method === 'POST'
  check(post || req.method === 'GET', '不支援', 405)
  // The LAN invitation uses a literal IPv4 address. Do not trust arbitrary DNS
  // names, even if the browser's Origin matches that name.
  const authority = req.headers.host?.toLowerCase()
  const authoritySuffix = port === 80 ? '' : ':' + port
  const localHosts = new Set(['localhost' + authoritySuffix, '127.0.0.1' + authoritySuffix])
  const local = req.socket.remoteAddress === '127.0.0.1' && localHosts.has(authority)
  check(local || authority === req.socket.localAddress + authoritySuffix, '來源不符', 403)
  if (req.headers.origin) check(req.headers.origin === 'http://' + authority, '來源不符', 403)
  if (post) check(req.headers['x-room'] === '1', '來源不符', 403)
  if (!post) {
    const key = ['/', '/room', '/room/'].includes(p) ? '/index.html' : p
    if (assets.has(key)) {
      res.setHeader(
        'Content-Type',
        { html: 'text/html', js: 'text/javascript', css: 'text/css' }[key.split('.').pop()] +
          '; charset=utf-8',
      )
      return res.end(assets.get(key))
    }
  }
  const token = req.headers.cookie
    ?.split(';')
    .map((v) => v.trim())
    .find((v) => v.startsWith('lr' + port + '='))
    ?.split('=')[1]
  const u = sessions.get(token)
  if (u === owner) check(local, '來源不符', 403)
  if (!post && p === '/state')
    return json(res, {
      open: pin !== null,
      canCreate: local && !pin,
      returning: u?.away ? u.name : null,
      hostReturn: !!(u?.away && local && u === owner),
      lan: host === '0.0.0.0',
    })
  if (post && (p === '/join' || p === '/create')) {
    const b = await body(req),
      ip = req.socket.remoteAddress
    const create = p === '/create'
    const submitted = roomPin(b.pin)
    if (create) {
      check(local, '僅限主機在 localhost 開房', 403)
      check(!pin, '房間已開啟，請重新整理', 409)
    } else if (!u || (u.away && !(local && u === owner))) {
      check(pin, '請等候主機開房', 409)
      const now = Date.now()
      const failures = (attempts.get(ip) || []).filter((t) => now - t < 60000)
      check(failures.length < 5, '錯誤次數過多，請稍後再試（最多 60 秒）', 429)
      if (submitted !== pin) {
        attempts.set(ip, [...failures, now])
        check(false, 'PIN 不正確', 403)
      }
      attempts.delete(ip)
      check(u || members.size < 100, '房間已滿', 409)
    }
    const name = typeof b.name === 'string' ? b.name.normalize('NFKC').trim() : ''
    check(name && name.length <= 24 && !/[\p{Cc}\p{Cf}]/u.test(name), '請使用 1 至 24 字的名稱')
    check(
      ![...members.values()].some((v) => v !== u && v.name.toLowerCase() === name.toLowerCase()),
      '這個名稱已使用',
      409,
    )
    const v = u || { id: randomUUID(), streams: new Set(), times: [] }
    if (create) {
      pin = submitted
      owner = v
    }
    v.away = false
    v.name = name
    if (!u) {
      const key = randomBytes(32).toString('hex')
      sessions.set(key, v)
      members.set(v.id, v)
      res.setHeader(
        'Set-Cookie',
        'lr' + port + '=' + key + '; HttpOnly; Path=/; SameSite=Strict; Max-Age=604800',
      )
    }
    emit('member', profile(v))
    return json(res, profile(v))
  }
  check(u && !u.away, '請重新加入', 401)
  if (post && p.startsWith('/upload/')) return receivePart(req, res, url, u)
  if (post && p === '/leave') {
    dropPart(u)
    u.away = true
    for (const stream of u.streams) {
      push(stream, 'left', {})
      stream.end()
    }
    u.streams.clear()
    emit('member', profile(u))
    return json(res, { ok: true })
  }
  if (p === '/cache') {
    check(local && u === owner, '僅限開房者', 403)
    if (!post) return json(res, { bytes: used, count: files.size, version: cacheVersion })
    const b = await body(req)
    check(!u.away && b.confirmed === true, '請確認清理', 400)
    if (downloads) await waitForDownloadClose()
    check(!u.away, '請重新加入', 401)
    check(!cleaning && !active && !downloads, '正在傳輸檔案或清理中，請稍後再試', 409)
    check(b.version === cacheVersion, '附件已變更，請重新開啟清理視窗', 409)
    cleaning = true
    let freed = 0,
      count = 0,
      failed = 0
    try {
      for (const m of files.values()) {
        try {
          freed += expire(m, 'manual')
          count++
        } catch {
          failed++
        }
      }
      return json(res, { freed, count, failed })
    } finally {
      cleaning = false
    }
  }
  if (post && p === '/pin') {
    check(local && u === owner, '僅限開房者', 403)
    const b = await body(req)
    check(!u.away, '請重新加入', 401)
    check(Object.hasOwn(b, 'pin'), '請提供 PIN 欄位')
    const next = roomPin(b.pin)
    if (pin !== next) attempts.clear()
    pin = next
    return json(res, { ok: true })
  }
  if (post && p === '/stop') {
    check(local && u === owner, '僅限開房者', 403)
    check((await body(req)).confirmed === true, '請再次確認結束房間', 400)
    check(!u.away, '請重新加入', 401)
    emit('ended', {})
    res.on('finish', () => {
      server.close()
      setTimeout(() => process.exit(), 300)
    })
    return json(res, { ok: true })
  }
  if (!post && p === '/invite.svg') {
    const address = url.searchParams.get('address')
    check(addresses().includes(address), '無效的區網網址')
    const qr = qrcode(0, 'M')
    qr.addData(address)
    qr.make()
    res.setHeader('Content-Type', 'image/svg+xml')
    return res.end(qr.createSvgTag(8, 32))
  }
  if (!post && p === '/me')
    return json(res, {
      ...profile(u),
      pending: u.part?.key,
      owner: local && u === owner,
      storage: local && u === owner ? folder : undefined,
      addresses: addresses(),
    })
  if (!post && p === '/events') {
    check(u.streams.size < 8, '請稍後再試', 429)
    res.writeHead(200, { 'Content-Type': 'text/event-stream', Connection: 'keep-alive' })
    u.streams.add(res)
    const messages = []
    for (const list of chats.values()) if (visible(list[0], u)) messages.push(...list)
    push(res, 'sync', {
      members: [...members.values()].map(profile),
      messages: messages.sort((a, b) => a.id - b.id),
    })
    emit('member', profile(u))
    const timer = setInterval(() => res.write(': ping\n\n'), 15000)
    res.on('close', () => {
      clearInterval(timer)
      u.streams.delete(res)
      emit('member', profile(u))
    })
    return
  }
  if (post && p === '/send') {
    rateLimit(u)
    const to = url.searchParams.get('to') || ''
    check(!to || (members.has(to) && to !== u.id), '找不到收件人')
    const isFile = !!req.headers['x-filename']
    const text = isFile
      ? decodeURIComponent(req.headers['x-caption'] || '')
      : String((await body(req)).text || '').trim()
    check((text || isFile) && text.length <= 5000, '請輸入 1 至 5000 字')
    const file = isFile ? await upload(req, u) : null
    return json(res, { id: publish(u, to, text, file) })
  }
  if (!post && p.startsWith('/file/')) {
    const m = files.get(p.slice(6))
    check(m && visible(m, u), '附件不存在或已過期', 404)
    check(!cleaning, '正在清理附件', 409)
    const { id, name, size } = m.file
    const range = req.headers.range
    const match = range?.match(/^bytes=([0-9]*)-([0-9]*)$/)
    const suffix = match && !match[1]
    const start = suffix ? Math.max(0, size - Number(match[2])) : Number(match?.[1] || 0)
    const end = !suffix && match?.[2] ? Math.min(size - 1, Number(match[2])) : size - 1
    res.setHeader('Accept-Ranges', 'bytes')
    if (range && (!match || start > end)) {
      res.setHeader('Content-Range', 'bytes */' + size)
      check(false, 'Invalid range', 416)
    }
    const fd = fs.openSync(path.join(folder, id), 'r')
    if (range) res.setHeader('Content-Range', 'bytes ' + start + '-' + end + '/' + size)
    res.writeHead(range ? 206 : 200, {
      'Content-Disposition':
        "attachment; filename*=UTF-8''" + encodeURIComponent(name).replace(/'/g, '%27'),
      'Content-Type': 'application/octet-stream',
      'Content-Length': end - start + 1,
    })
    const key = url.searchParams.get('track')
    let sent = start,
      last = 0
    function report(state) {
      if (!key) return
      last = Date.now()
      for (const s of u.streams) push(s, 'download', { key, sent, state })
    }
    downloads++
    try {
      await pipeline(
        fs.createReadStream(null, { fd, start, end }),
        new Transform({
          transform(b, _, cb) {
            sent += b.length
            if (Date.now() - last >= 300) report('active')
            cb(null, b)
          },
        }),
        res,
      )
      report('done')
    } catch (err) {
      report('interrupted')
      throw err
    } finally {
      downloads--
      if (!downloads) for (const notify of downloadWaiters) notify()
    }
  }
  check(false, '找不到頁面', 404)
}
const server = http.createServer({ maxHeaderSize: 65536 }, (req, res) =>
  handle(req, res).catch((e) => {
    if (!res.headersSent) json(res, { error: e.status ? e.message : '請求失敗' }, e.status || 500)
    else res.destroy()
  }),
)
setInterval(() => {
  for (const [ip, t] of attempts) if (Date.now() - t.at(-1) >= 60000) attempts.delete(ip)
}, 60000).unref()
server.requestTimeout = 60 * 60 * 1000
server.on('error', (err) => {
  if (standalone && port === 8788 && ['EADDRINUSE', 'EACCES'].includes(err.code)) {
    port = 0
    server.listen(port, host)
    return
  }
  console.error('LAN Room could not start:', err.message)
  if (standalone && process.stdin.isTTY) {
    console.error('Press Enter to exit.')
    process.stdin.once('data', () => process.exit(1))
  } else process.exit(1)
})
server.once('listening', () => {
  port = server.address().port
  const url = 'http://127.0.0.1:' + port + '/room'
  console.log('LAN ROOM   ' + url)
  if (standalone && !options.has('--no-browser')) {
    const browser = spawn(path.join(process.env.SystemRoot, 'explorer.exe'), [url], {windowsHide:true})
    browser.on('error', () => console.log('Open the URL above in your browser.'))
    browser.unref()
  }
  for (const url of addresses()) console.log('LAN   ' + url)
  console.log('Open the localhost page to create a room with an optional 4-digit PIN.')
  console.log('Type CLEAR to clear public chat. Ctrl+C to stop.')
})
server.listen(port, host)
if (process.stdin.isTTY)
  readline.createInterface({ input: process.stdin }).on('line', (s) => {
    if (s === 'CLEAR') clearRoom()
  })
process.on('exit', () => {
  try {
    fs.rmSync(folder, { recursive: true, force: true })
  } catch {}
})
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit())
