'use strict'
const $ = (s) => document.querySelector(s)
const el = (tag, cls = '', text = '') =>
  Object.assign(document.createElement(tag), { className: cls, textContent: text })
const icon = (id) => {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  s.innerHTML = '<use href="#' + id + '"/>'
  return s
}
const shell = $('#shell'),
  feed = $('#feed'),
  input = $('#text'),
  join = $('#join'),
  members = new Map(),
  historyMap = new Map(),
  unread = new Map(),
  drafts = new Map()
let creating = false
let me,
  peer = '',
  source,
  timer,
  busy = false,
  attached = null,
  ready = false
const size = (n) =>
  n >= 1048576
    ? (n / 1048576).toFixed(2) + ' MiB'
    : n >= 1024
      ? (n / 1024).toFixed(1) + ' KiB'
      : n + ' B'
function toast(s) {
  $('#toast').textContent = s
  $('#toast').hidden = false
  clearTimeout(timer)
  timer = setTimeout(() => ($('#toast').hidden = true), 3000)
}
async function copy(s) {
  try {
    await navigator.clipboard.writeText(s)
  } catch {
    const field = el('textarea')
    field.value = s
    ;($('#links').open ? $('#links') : document.body).append(field)
    field.select()
    const ok = document.execCommand('copy')
    field.remove()
    if (!ok) return prompt(tr('請複製'), s)
  }
  toast(tr('已複製'))
}
function avatar(u) {
  return el(
    'span',
    'avatar c' + (u.id.charCodeAt(0) % 5) + (u.online ? ' online' : ''),
    Array.from(u.name)[0].toUpperCase(),
  )
}
function badge(node, id) {
  node.hidden = !unread.get(id)
  node.textContent = unread.get(id) || ''
}
function person(u, dm = false) {
  const b = el('button', peer === u.id ? 'selected' : '')
  b.append(avatar(u), el('span', 'name', u.name + (u.id === me.id ? tr('（我）') : '')))
  b.onclick = () => (u.id === me.id ? edit() : openChat(u.id))
  if (dm) {
    const e = el('em')
    badge(e, u.id)
    b.append(e)
  }
  return b
}
function sidebar() {
  const all = [...members.values()],
    online = all.filter((v) => v.online)
  const self = members.get(me.id)
  $('#profile').replaceChildren(avatar(self), el('span', 'name', self.name), el('span', '', '✎'))
  $('#count').textContent = online.length
  $('#list').replaceChildren()
  for (const flag of [true, false]) {
    const group = all.filter((v) => v.online === flag)
    if (group.length)
      $('#list').append(
        el('h3', '', (flag ? tr('在線') : tr('離線')) + ' — ' + group.length),
        ...group.map((v) => person(v)),
      )
  }
  $('#dms').replaceChildren()
  const ids = [...new Set([peer, ...historyMap.keys()])].filter(Boolean)
  ids.sort((a, b) => (historyMap.get(b)?.at(-1)?.id || 0) - (historyMap.get(a)?.at(-1)?.id || 0))
  for (const id of ids) $('#dms').append(person(members.get(id), true))
  if (!ids.length) $('#dms').append(el('p', '', tr('點選成員開始私聊')))
  $('#room').classList.toggle('selected', !peer)
  badge($('#room em'), '')
  const target = members.get(peer)
  $('#prefix').textContent = $('#mark').textContent = peer ? '@' : '#'
  $('#title').textContent = target?.name || 'room'
  $('#sub').textContent = peer
    ? tr('私人訊息 · ') + (target.online ? tr('在線') : tr('離線'))
    : tr('公開聊天室')
  $('#intro h1').textContent = peer ? tr('與 ') + target.name + tr(' 的私聊') : tr('歡迎來到 #room')
  $('#intro p').textContent = peer
    ? tr('只有你和對方能在聊天室查看這段對話。')
    : tr('所有成員都能看到這裡的訊息和附件。主機重啟後會清空紀錄。')
  input.placeholder = peer ? tr('傳訊息給 @') + target.name : tr('傳送訊息到 #room')
}
function renderMessage(m) {
  const u = members.get(m.from),
    a = el('article'),
    d = el('div')
  const dt = new Date(m.time)
  d.append(
    el('label', '', u.name),
    el(
      'time',
      '',
      dt.toLocaleString(english ? 'en-GB' : 'zh-HK', {
        month: 'numeric',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      }),
    ),
  )
  a.append(avatar(u), d)
  if (m.text) {
    d.append(el('div', 'body', m.text))
    const c = el('button', 'copy')
    c.title = tr('複製文字')
    c.append(icon('copy'))
    c.onclick = () => copy(m.text)
    a.append(c)
  }
  if (m.file) {
    const f = m.file,
      link = el('a', 'file'),
      title = el('span', '', f.name)
    link.onclick = () => trackDownload(link, f)
    link.href = '/file/' + f.id
    link.download = f.name
    link.title = f.name
    title.append(el('small', '', size(f.size) + tr(' · 下載附件')))
    link.append(title, icon('save'))
    d.append(link)
  }
  if (m.expired)
    d.append(el('small', 'expired', m.expired === 'fifo' ? tr('附件已過期') : tr('附件已清理')))
  return a
}
function redraw() {
  $('#messages').replaceChildren(...(historyMap.get(peer) || []).map(renderMessage))
  feed.scrollTop = feed.scrollHeight
}
function closePanels() {
  shell.classList.remove('left', 'right')
}
function openChat(id) {
  if (busy) return toast(tr('附件傳送中，請稍候'))
  drafts.set(peer, { text: input.value, file: attached })
  peer = id
  unread.delete(id)
  closePanels()
  input.value = drafts.get(peer)?.text || ''
  attach(drafts.get(peer)?.file || null)
  sidebar()
  redraw()
  resize()
}
function record(m) {
  const id = m.to ? (m.from === me.id ? m.to : m.from) : ''
  const list = historyMap.get(id) || []
  list.push(m)
  if (list.length > 500) list.shift()
  historyMap.set(id, list)
  return id
}
function status(ok) {
  ready = ok
  $('#status').textContent = ok ? tr('● 已連線') : tr('重新連線中…')
  $('#send').disabled = busy || !ok
}
let finished = false
function finishRoom(ended) {
  if (finished) return
  finished = true
  source?.close()
  if (!ended) return location.reload()
  document.body.replaceChildren(el('p', 'ended', tr('房間已結束，所有成員已離線。')))
}
const cacheDialog = $('#cacheDialog'),
  confirmCache = $('#cacheConfirm')
let cacheVersion
$('#cacheBtn').onclick = async () => {
  $('#cacheStats').textContent = tr('正在統計附件…')
  $('#cacheError').textContent = ''
  confirmCache.disabled = true
  cacheDialog.showModal()
  try {
    const r = await fetch('/cache'),
      data = await r.json()
    if (!r.ok) throw Error(data.error)
    cacheVersion = data.version
    $('#cacheStats').textContent =
      data.count + tr(' 個附件 · 已用 ') + size(data.bytes) + ' / 2 GiB'
    confirmCache.disabled = !data.count
  } catch (err) {
    $('#cacheError').textContent = tr(err.message)
  }
}
$('#cacheCancel').onclick = () => cacheDialog.close()
confirmCache.onclick = async () => {
  confirmCache.disabled = true
  $('#cacheCancel').disabled = true
  $('#cacheError').textContent = ''
  try {
    const r = await fetch('/cache', {
      method: 'POST',
      headers: { 'X-Room': '1' },
      body: JSON.stringify({ confirmed: true, version: cacheVersion }),
    })
    const data = await r.json()
    if (!r.ok) throw Error(data.error)
    cacheDialog.close()
    toast(
      tr('已清理 ') +
        data.count +
        tr(' 個附件，釋放 ') +
        size(data.freed) +
        (data.failed ? tr('，失敗 ') + data.failed + tr(' 個') : ''),
    )
  } catch (err) {
    $('#cacheError').textContent = tr(err.message)
    confirmCache.disabled = false
  } finally {
    $('#cacheCancel').disabled = false
  }
}
const exitDialog = $('#exitDialog')
$('#exitRoom').onclick = () => {
  if (busy) return toast(tr('正在傳送，請稍候'))
  $('#exitTitle').textContent = tr('退出聊天室')
  $('#exitNote').textContent = me.owner
    ? tr('只退出會讓房間繼續運作。你可用同一瀏覽器回來管理房間。')
    : tr('退出後其他人仍可聊天。重新加入時需使用目前的房間 PIN。')
  $('#exitError').textContent = ''
  $('#leaveChat').hidden = false
  $('#endRoom').hidden = !me.owner
  $('#confirmEnd').hidden = true
  exitDialog.showModal()
}
$('#cancelExit').onclick = () => exitDialog.close()
$('#endRoom').onclick = () => {
  $('#exitTitle').textContent = tr('確定結束房間？')
  $('#exitNote').textContent = tr(
    '所有成員將立即斷線，所有聊天紀錄與暫存附件都會清空，無法復原。請先下載要保留的檔案。',
  )
  $('#leaveChat').hidden = $('#endRoom').hidden = true
  $('#confirmEnd').hidden = false
  $('#cancelExit').focus()
}
async function exitAction(end) {
  const button = end ? $('#confirmEnd') : $('#leaveChat')
  button.disabled = true
  try {
    const r = await fetch(end ? '/stop' : '/leave', {
      method: 'POST',
      headers: { 'X-Room': '1' },
      body: JSON.stringify({ confirmed: end }),
    })
    if (!r.ok) throw Error((await r.json()).error)
    finishRoom(end)
  } catch (err) {
    $('#exitError').textContent = tr(err.message)
  } finally {
    button.disabled = false
  }
}
$('#leaveChat').onclick = () => exitAction(false)
$('#confirmEnd').onclick = () => exitAction(true)
function connect() {
  if (finished) return
  shell.hidden = false
  status(false)
  source = new EventSource('/events')
  function listen(type, fn) {
    source.addEventListener(type, (e) => fn(JSON.parse(e.data)))
  }
  listen('download', (data) => receiving.get(data.key)?.(data))
  listen('left', () => finishRoom(false))
  listen('ended', () => finishRoom(true))
  listen('sync', (data) => {
    members.clear()
    historyMap.clear()
    for (const u of data.members) members.set(u.id, u)
    for (const m of data.messages) record(m)
    sidebar()
    redraw()
    status(true)
  })
  listen('member', (u) => {
    const changed = members.get(u.id)?.name !== u.name
    members.set(u.id, u)
    sidebar()
    if (changed && historyMap.size) redraw()
  })
  listen('message', (m) => {
    const id = record(m)
    if (id === peer) {
      const down = m.from === me.id || feed.scrollHeight - feed.scrollTop - feed.clientHeight < 120
      const box = $('#messages')
      box.append(renderMessage(m))
      if (box.childElementCount > 500) box.firstChild.remove()
      if (down) feed.scrollTop = feed.scrollHeight
    } else if (m.from !== me.id) unread.set(id, (unread.get(id) || 0) + 1)
    sidebar()
  })
  listen('expired', (m) => {
    const id = m.to ? (m.from === me.id ? m.to : m.from) : ''
    const item = historyMap.get(id)?.find((v) => v.id === m.id)
    if (!item?.file) return
    const link = document.querySelector('a[href="/file/' + item.file.id + '"]')
    item.file = null
    item.expired = m.reason
    link?.replaceWith(
      el('small', 'expired', m.reason === 'fifo' ? tr('附件已過期') : tr('附件已清理')),
    )
  })
  listen('clear', () => {
    historyMap.delete('')
    unread.delete('')
    sidebar()
    if (!peer) redraw()
  })
  source.onerror = async () => {
    status(false)
    try {
      const r = await fetch('/me')
      if (r.status === 401 || (r.ok && (await r.json()).id !== me.id)) location.reload()
      else if (source.readyState === 2) setTimeout(connect, 2000)
    } catch {
      if (source.readyState === 2) setTimeout(connect, 3000)
    }
  }
}
function resize() {
  input.style.height = 'auto'
  input.style.height = input.scrollHeight + 'px'
}
function attach(file) {
  if (file && (!file.size || file.size > 1073741824))
    return toast(tr('請選擇非空且不超過 1 GiB 的檔案'))
  attached = file
  $('#attachment').hidden = !file
  $('#attachment span').textContent = file ? file.name + ' · ' + size(file.size) : ''
}
function transferKey() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) =>
    n.toString(16).padStart(2, '0'),
  ).join('')
}
function meter(file, up) {
  const box = el('div', 'meter'),
    title = el('div', 'row'),
    name = el('span', ''),
    stats = el('small'),
    bar = el('progress')
  bar.max = file.size
  bar.value = 0
  bar.setAttribute('aria-label', file.name)
  title.append(name)
  box.append(title, bar, stats)
  $('#transfers').append(box)
  let prev = 0,
    at = performance.now(),
    rate = 0,
    last = '',
    total = 0
  function paint() {
    name.textContent = tr(up ? '上傳' : '下載') + ' · ' + file.name
    const seconds = rate ? Math.ceil((file.size - total) / rate) : 0
    const eta =
      seconds >= 60 ? Math.floor(seconds / 60) + 'm ' + (seconds % 60) + 's' : seconds + 's'
    stats.textContent =
      (last ? tr(last) + ' · ' : '') +
      Math.floor((100 * total) / file.size) +
      '% · ' +
      size(total) +
      ' / ' +
      size(file.size) +
      ' · ' +
      (rate ? size(rate) + '/s' : '—') +
      ' · ' +
      tr('剩餘') +
      ' ' +
      (total === file.size ? '0s' : rate ? eta : '—')
  }
  function update(bytes, state = '') {
    const now = performance.now(),
      dt = now - at
    if (state || bytes < prev) {
      rate = 0
      prev = bytes
      at = now
    } else if (dt >= 300 || bytes === file.size) {
      const instant = ((bytes - prev) * 1000) / Math.max(1, dt)
      if (instant > 0) rate = rate ? rate * 0.6 + instant * 0.4 : instant
      at = now
      prev = bytes
    }
    total = bytes
    last = state
    bar.value = bytes
    paint()
  }
  box.translateMeter = paint
  paint()
  return {
    box,
    title,
    update,
    finish(ok) {
      if (ok) {
        total = file.size
        bar.value = total
        last = '完成'
        paint()
      }
      setTimeout(() => box.remove(), ok ? 4500 : 9000)
    },
  }
}
const receiving = new Map()
function trackDownload(link, f) {
  const key = transferKey(),
    view = meter(f, false)
  link.href = '/file/' + f.id + '?track=' + key
  setTimeout(() => (link.href = '/file/' + f.id), 0)
  let timer
  receiving.set(key, ({ sent, state }) => {
    clearTimeout(timer)
    if (state === 'active') {
      view.update(sent)
      timer = setTimeout(() => receiving.get(key)?.({ sent, state: 'interrupted' }), 30000)
    } else {
      view.update(sent, state === 'done' ? '' : '下載中斷，請查看瀏覽器')
      view.finish(state === 'done')
      receiving.delete(key)
    }
  })
  receiving.get(key)({ sent: 0, state: 'active' })
}
window.addEventListener('beforeunload', (e) => {
  if (!finished && busy && attached) {
    e.preventDefault()
    e.returnValue = ''
  }
})
const partSize = 4 * 1024 ** 2
async function sendFile(file, text, to) {
  const view = meter(file, true),
    key = transferKey()
  const pause = el('button'),
    cancel = el('button')
  let current = null,
    started = false,
    paused = false,
    cancelled = false,
    offset = 0,
    wake,
    retries = 0,
    finishing = false
  function labels() {
    pause.textContent = tr(paused ? '繼續' : '暫停')
    cancel.textContent = tr('取消')
  }
  labels()
  view.title.append(pause, cancel)
  const repaint = view.box.translateMeter
  view.box.translateMeter = () => {
    repaint()
    labels()
  }
  function wait(ms) {
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, ms)
      wake = () => {
        clearTimeout(timer)
        resolve()
      }
    })
  }
  pause.onclick = () => {
    paused = !paused
    labels()
    if (paused) current?.abort()
    wake?.()
  }
  cancel.onclick = () => {
    cancelled = true
    current?.abort()
    wake?.()
  }
  function request(op, body) {
    return new Promise((resolve, reject) => {
      const x = (current = new XMLHttpRequest())
      x.open('POST', '/upload/' + op + '?key=' + key + '&offset=' + offset)
      x.setRequestHeader('X-Room', '1')
      x.responseType = 'json'
      x.timeout = 120000
      if (op === 'chunk') x.upload.onprogress = (e) => view.update(offset + e.loaded)
      x.onloadend = () => {
        current = null
        if (x.status === 200 && x.response) resolve(x.response)
        else reject({ status: x.status, message: x.response?.error })
      }
      x.send(body)
    })
  }
  const meta = JSON.stringify({ to, text, size: file.size, name: file.name })
  const cancelJob = async (id) => {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 5000)
    try {
      return await fetch('/upload/cancel?key=' + id, {
        method: 'POST',
        headers: { 'X-Room': '1' },
        signal: controller.signal,
      })
    } catch {
      return null
    } finally {
      clearTimeout(timeout)
    }
  }
  let sync = true,
    ok = false
  try {
    if (me.pending) {
      if (
        !confirm(
          english
            ? 'Discard the unfinished upload from an earlier page and start this file?'
            : '要捨棄先前分頁未完成的上傳，改傳這個檔案嗎？',
        )
      ) {
        cancelled = true
        return false
      }
      const result = await cancelJob(me.pending)
      if (!result?.ok) {
        toast(tr('傳送失敗，請檢查連線'))
        return false
      }
      delete me.pending
    }
    while (!cancelled) {
      if (paused) {
        view.update(offset, '已暫停')
        await wait(1000)
        continue
      }
      try {
        if (sync) {
          started = true
          const r = await request('start', meta)
          if (r.done) {
            ok = true
            break
          }
          offset = r.offset
          sync = false
          view.update(offset)
          if (offset < file.size) {
            finishing = false
            cancel.disabled = pause.disabled = false
          }
          continue
        }
        if (offset === file.size) {
          finishing = true
          cancel.disabled = pause.disabled = true
          const r = await request('finish')
          ok = r.done
          break
        }
        const r = await request('chunk', file.slice(offset, offset + partSize))
        offset = r.offset
        view.update(offset)
        retries = 0
      } catch (e) {
        sync = true
        if (cancelled || paused) continue
        if (e.status && ![408, 423, 502, 503, 504].includes(e.status)) {
          toast(tr(e.message || tr('傳送失敗，請檢查連線')))
          break
        }
        if (++retries > 180) {
          toast(tr('傳送失敗，請檢查連線'))
          break
        }
        view.update(offset, '等待重新連線')
        await wait(Math.min(10000, 500 * 2 ** retries))
      }
    }
  } finally {
    if (!ok) {
      if (started && !finishing) {
        const r = await cancelJob(key)
        if (!r?.ok && !me.pending) me.pending = key
      }
      view.update(offset, cancelled ? '已取消' : '傳送失敗')
    }
    pause.remove()
    cancel.remove()
    view.finish(ok)
  }
  return ok
}
async function send() {
  const text = input.value.trim()
  if (!ready || busy || (!text && !attached)) return
  busy = true
  input.readOnly = true
  status(ready)
  try {
    if (attached) {
      if (!(await sendFile(attached, text, peer))) return
    } else {
      const r = await fetch('/send?to=' + peer, {
        method: 'POST',
        headers: { 'X-Room': '1' },
        body: JSON.stringify({ text }),
      })
      if (!r.ok) return toast(tr((await r.json()).error))
    }
    input.value = ''
    attach(null)
    resize()
    input.focus()
  } catch {
    toast(tr('傳送失敗，請檢查連線'))
  } finally {
    busy = false
    input.readOnly = false
    status(ready)
  }
}

input.oninput = resize
input.onkeydown = (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
    e.preventDefault()
    send()
  }
}
input.onpaste = (e) => {
  if (!busy && e.clipboardData.files.length) {
    e.preventDefault()
    attach(e.clipboardData.files[0])
  }
}
$('#send').onclick = send
$('#attach').onclick = () => {
  if (!busy) $('#file').click()
}
$('#file').onchange = (e) => {
  if (!busy && e.target.files[0]) attach(e.target.files[0])
  e.target.value = ''
}
$('#remove').onclick = () => {
  if (!busy) attach(null)
}
window.ondragover = (e) => {
  e.preventDefault()
  $('main').classList.add('drag')
}
window.ondragleave = () => $('main').classList.remove('drag')
window.ondrop = (e) => {
  e.preventDefault()
  window.ondragleave()
  if (!busy && ready && e.dataTransfer.files[0]) attach(e.dataTransfer.files[0])
}
$('#room').onclick = () => openChat('')
$('#shade').onclick = closePanels
$('#openNav').onclick = () => shell.classList.add('left')
function panel(show) {
  if (innerWidth <= 980) {
    closePanels()
    shell.classList.toggle('right', show)
  } else shell.classList.toggle('compact', !show)
}
$('#newdm').onclick = () => panel(true)
$('#toggle').onclick = () =>
  panel(
    innerWidth <= 980 ? !shell.classList.contains('right') : shell.classList.contains('compact'),
  )
$('#close').onclick = () => panel(false)
const pinDialog = $('#pinDialog'),
  newPin = $('#newPin')
newPin.oninput = () => {
  $('#savePin').textContent = newPin.value ? tr('儲存新 PIN') : tr('恢復預設 0000')
}
$('#changePin').onclick = () => {
  newPin.value = ''
  newPin.oninput()
  $('#pinError').textContent = ''
  pinDialog.showModal()
  newPin.focus()
}
$('#cancelPin').onclick = () => pinDialog.close()
pinDialog.onclose = () => {
  newPin.value = ''
}
$('#pinForm').onsubmit = async (e) => {
  e.preventDefault()
  const value = newPin.value
  $('#savePin').disabled = true
  try {
    const r = await fetch('/pin', {
      method: 'POST',
      headers: { 'X-Room': '1' },
      body: JSON.stringify({ pin: value }),
    })
    if (!r.ok) throw Error((await r.json()).error)
    pinDialog.close()
    toast(value && value !== '0000' ? tr('房間 PIN 已更新') : tr('已恢復預設 PIN 0000'))
  } catch (err) {
    $('#pinError').textContent = tr(err.message)
  } finally {
    $('#savePin').disabled = false
  }
}
$('#share').onclick = () => {
  const box = $('#links div')
  box.replaceChildren()
  if (me.addresses.length) {
    const image = el('img', 'qr')
    image.alt = tr('掃描加入 LAN Room')
    const select = el('select')
    select.setAttribute('aria-label', tr('區網網址'))
    for (const url of me.addresses) select.add(new Option(url, url))
    const field = el('input')
    field.id = 'inviteUrl'
    field.readOnly = true
    field.setAttribute('aria-label', tr('邀請連結'))
    field.onclick = () => field.select()
    const b = el('button', 'inviteCopy'),
      label = el('span', '', tr('複製邀請連結'))
    b.append(icon('copy'), label)
    label.setAttribute('aria-live', 'polite')
    let reset
    b.onclick = async () => {
      const url = field.value
      try {
        await navigator.clipboard.writeText(url)
      } catch {
        field.focus()
        field.select()
        try {
          if (!document.execCommand('copy')) throw Error()
        } catch {
          label.textContent = tr('已選取，請手動複製')
          return
        }
      }
      if (url !== field.value) return
      label.textContent = tr('已複製邀請連結')
      clearTimeout(reset)
      reset = setTimeout(() => (label.textContent = tr('複製邀請連結')), 2400)
    }
    const change = () => {
      image.src = '/invite.svg?address=' + encodeURIComponent(select.value)
      field.value = select.value
      label.textContent = tr('複製邀請連結')
    }
    if (me.addresses.includes(location.href)) select.value = location.href
    if (me.addresses.length > 1) box.append(el('p', '', tr('選取與對方同一網段的網址')), select)
    box.append(field, b, image)
    select.onchange = change
    change()
  }

  if (!me.addresses.length)
    box.append(el('p', '', tr('目前僅限本機，請使用 Start-LAN.cmd 啟動區網模式。')))
  if (me.owner) {
    if (me.storage) {
      const details = el('details')
      details.append(
        el('summary', '', tr('本房間的附件暫存位置')),
        el('code', '', me.storage),
        el('p', '', tr('只限房主查看。關房後會清理暫存，請先下載要保留的檔案。')),
      )
      box.append(details)
    }
  }
  $('#links').showModal()
}
$('.x').onclick = () => $('#links').close()
function edit() {
  $('#name').value = members.get(me.id).name
  $('#codeLabel').hidden = true
  $('#pin').required = false
  $('#join h1').textContent = tr('修改暱稱')
  $('#join p').textContent = tr('所有成員都會看到新名稱。按 Esc 取消。')
  $('.primary').textContent = tr('儲存')
  $('#error').textContent = ''
  join.showModal()
}
$('#profile').onclick = edit
join.oncancel = (e) => {
  if (!me) e.preventDefault()
}
$('form').onsubmit = async (e) => {
  e.preventDefault()
  $('.primary').disabled = true
  try {
    const r = await fetch(creating ? '/create' : '/join', {
      method: 'POST',
      headers: { 'X-Room': '1' },
      body: JSON.stringify({ name: $('#name').value, pin: $('#pin').value.trim().toUpperCase() }),
    })
    if (!r.ok) throw Error((await r.json()).error)
    join.close()
    $('#pin').value = ''
    if (!me) {
      const show = creating
      creating = false
      await start()
      if (show && me?.addresses.length) $('#share').click()
    }
  } catch (err) {
    $('#error').textContent = tr(err.message)
  } finally {
    $('.primary').disabled = false
  }
}
let joinState
function showJoin(state, repaint = false) {
  if (!state.open && !state.canCreate) {
    if (!join.open) join.showModal()
    $('#join p').textContent = tr('正在等待主機開房…')
    $('.primary').disabled = true
    return
  }
  creating = state.canCreate
  $('#join h1').textContent = creating ? tr('建立 LAN Room') : tr('加入 LAN Room')
  $('#join p').textContent = creating
    ? state.lan
      ? tr('PIN 留空時，知道網址的人只需填寫暱稱就能加入。開房後可隨時修改。')
      : tr('本機限定模式。若要讓手機掃碼，請改用 Start-LAN.cmd。')
    : tr('若房主未更改 PIN，只需填寫暱稱。')
  $('#codeLabel span').textContent = tr('房間 PIN（選填）')
  $('.primary').textContent = creating ? tr('建立房間') : tr('進入聊天室')
  if (state.returning) {
    if (!repaint) $('#name').value = state.returning
    $('#codeLabel').hidden = state.hostReturn
    $('#join h1').textContent = tr('已退出聊天室')
    $('#join p').textContent = state.hostReturn
      ? tr('房間仍在運行。可用原房主身分返回。')
      : tr('房間仍在運行。若房主已設定 PIN，請輸入後再加入。')
    $('.primary').textContent = tr('重新加入')
  }
  $('.primary').disabled = false
  if (!join.open) join.showModal()
}
async function start() {
  try {
    const r = await fetch('/me')
    if (r.status === 401) {
      joinState = await (await fetch('/state')).json()
      showJoin(joinState)
      if (!joinState.open && !joinState.canCreate) setTimeout(start, 2500)
      return
    }
    if (!r.ok) throw Error()
    me = await r.json()
    if (join.open) join.close()
    $('#changePin').hidden = $('#cacheBtn').hidden = !me.owner
    connect()
  } catch {
    setTimeout(start, 2000)
  }
}
const translations = {
  關閉側欄: 'Close sidebar',
  邀請成員: 'Invite members',
  文字頻道: 'Text channels',
  '私人訊息 ': 'Direct messages',
  開始私聊: 'New direct message',
  修改暱稱: 'Change nickname',
  頻道: 'Channels',
  公開聊天室: 'Public chat',
  '修改房間 PIN': 'Change room PIN',
  成員列表: 'Member list',
  退出: 'Leave',
  移除附件: 'Remove attachment',
  附上檔案: 'Attach file',
  訊息: 'Message',
  傳送: 'Send',
  '單檔上限 1 GiB': '1 GiB per file',
  清理緩存: 'Clear cache',
  成員: 'Members',
  關閉: 'Close',
  '加入 LAN Room': 'Join LAN Room',
  '使用預設 PIN 時，只需填寫暱稱。': 'For the default PIN, just enter your nickname.',
  暱稱: 'Nickname',
  你的顯示名稱: 'Display name',
  '房間 PIN': 'Room PIN',
  '留空使用 0000': 'Blank uses 0000',
  進入聊天室: 'Join room',
  '電腦可開啟邀請連結，手機可掃碼加入。請連上同一區網，若有自訂 PIN，請另行告知。':
    'Open the link on a computer or scan the code on a phone on the same network. Share any custom PIN separately.',
  清理附件緩存: 'Clear attachments',
  '附件總量超過 2 GiB 時，系統會自動移除最舊的附件，直到用量降至 80% 以下。':
    'Above 2 GiB, the oldest files expire until usage drops to 80% or less.',
  '將刪除本房間所有公開及私聊附件，無法復原。文字訊息與已下載的副本會保留。':
    'This permanently removes public and private attachments. Text and downloaded copies stay intact.',
  取消: 'Cancel',
  確認清理: 'Clear files',
  退出聊天室: 'Leave chat',
  結束房間: 'End room',
  確認結束並清空: 'End room and delete files',
  '只影響新加入的成員，已加入的成員會保持連線。邀請 QR Code 不變。':
    'Only new arrivals need the new PIN. Current members stay connected and the QR code stays the same.',
  '新 PIN（選填）': 'New PIN (optional)',
  '留空恢復 0000': 'Blank resets to 0000',
  '恢復預設後，知道網址的人只需填寫暱稱就能加入。':
    'With the default PIN, anyone with the link can join with a nickname.',
  '恢復預設 0000': 'Reset to 0000',
  請複製: 'Copy this text',
  已複製: 'Copied',
  '（我）': ' (you)',
  在線: 'Online',
  離線: 'Offline',
  點選成員開始私聊: 'Select a member to start a chat',
  '私人訊息 · ': 'Direct message · ',
  '與 ': 'Chat with ',
  ' 的私聊': '',
  '歡迎來到 #room': 'Welcome to #room',
  '只有你和對方能在聊天室查看這段對話。':
    'Only you and the recipient can see this conversation in chat.',
  '所有成員都能看到這裡的訊息和附件。主機重啟後會清空紀錄。':
    'Everyone in the room can see these messages and files. History clears when the server restarts.',
  '傳訊息給 @': 'Message @',
  '傳送訊息到 #room': 'Message #room',
  複製文字: 'Copy text',
  ' · 下載附件': ' · Download',
  附件已過期: 'Attachment expired',
  附件已清理: 'Attachment removed',
  '附件傳送中，請稍候': 'A file is transferring. Please wait.',
  '● 已連線': '● Connected',
  '重新連線中…': 'Reconnecting…',
  '房間已結束，所有成員已離線。': 'Room closed. All members have disconnected.',
  '正在統計附件…': 'Counting files…',
  ' 個附件 · 已用 ': ' files · Used ',
  '已清理 ': 'Removed ',
  ' 個附件，釋放 ': ' files · Freed ',
  '，失敗 ': ' · Failed ',
  ' 個': '',
  '正在傳送，請稍候': 'Sending. Please wait.',
  '只退出會讓房間繼續運作。你可用同一瀏覽器回來管理房間。':
    'The room will stay open. Return in this browser to manage it.',
  '退出後其他人仍可聊天。重新加入時需使用目前的房間 PIN。':
    'Others can keep chatting. Use the current PIN to rejoin.',
  '確定結束房間？': 'End this room?',
  '所有成員將立即斷線，所有聊天紀錄與暫存附件都會清空，無法復原。請先下載要保留的檔案。':
    'Everyone will disconnect. All messages and temporary files will be permanently deleted. Download anything you want to keep first.',
  '請選擇非空且不超過 1 GiB 的檔案': 'Select a nonempty file up to 1 GiB',
  上傳: 'Upload',
  下載: 'Download',
  剩餘: 'ETA',
  完成: 'Complete',
  '下載中斷，請查看瀏覽器': 'Download interrupted. Check your browser.',
  繼續: 'Resume',
  暫停: 'Pause',
  已暫停: 'Paused',
  '傳送失敗，請檢查連線': 'Send failed. Check your connection.',
  等待重新連線: 'Waiting to reconnect',
  已取消: 'Cancelled',
  傳送失敗: 'Transfer failed',
  '儲存新 PIN': 'Save new PIN',
  '房間 PIN 已更新': 'Room PIN updated',
  '已恢復預設 PIN 0000': 'PIN reset to 0000',
  '掃描加入 LAN Room': 'Scan to join LAN Room',
  區網網址: 'LAN address',
  邀請連結: 'Invite link',
  複製邀請連結: 'Copy invite link',
  '已選取，請手動複製': 'Selected. Copy manually.',
  已複製邀請連結: 'Invite link copied',
  選取與對方同一網段的網址: 'Choose the address on the same network as your guests',
  '目前僅限本機，請使用 Start-LAN.cmd 啟動區網模式。':
    'Local only. Run Start-LAN.cmd to allow network access.',
  本房間的附件暫存位置: 'Temporary file location',
  '只限房主查看。關房後會清理暫存，請先下載要保留的檔案。':
    'Visible to the host only. Download files before closing the room.',
  '所有成員都會看到新名稱。按 Esc 取消。': 'Everyone will see the new name. Esc cancels.',
  儲存: 'Save',
  '正在等待主機開房…': 'Waiting for the host…',
  '建立 LAN Room': 'Create LAN Room',
  'PIN 留空時，知道網址的人只需填寫暱稱就能加入。開房後可隨時修改。':
    'Leave the PIN blank to let anyone with the link join. You can change it later.',
  '本機限定模式。若要讓手機掃碼，請改用 Start-LAN.cmd。':
    'Local only. Run Start-LAN.cmd to invite other devices.',
  '若房主未更改 PIN，只需填寫暱稱。': 'If the host kept the default PIN, just enter your nickname.',
  '房間 PIN（選填）': 'Room PIN (optional)',
  建立房間: 'Create room',
  已退出聊天室: 'You left the chat',
  '房間仍在運行。可用原房主身分返回。': 'The room is still open. Return as host.',
  '房間仍在運行。若房主已設定 PIN，請輸入後再加入。':
    'The room is still open. Enter the current PIN if set.',
  重新加入: 'Rejoin',
  '請輸入 4 位數字或留空': 'Enter four digits or leave blank',
  內容太長: 'Content too long',
  格式不正確: 'Invalid format',
  '附件刪除失敗，請使用清理緩存重試': 'Could not delete attachment. Try clearing the cache.',
  '無法清理最舊附件，請稍後再試': 'Unable to remove the oldest attachment. Try again later.',
  檔名不正確: 'Invalid filename',
  '附件須介於 1 byte 和 1 GiB 之間': 'Files must be between 1 byte and 1 GiB',
  '房主正在清理附件，請稍後再試': 'The host is clearing files. Try again later.',
  '其他附件傳送中，請稍候': 'Another transfer is in progress. Please wait.',
  '其他檔案上傳中，請稍後再試': 'Upload space is busy. Try again later.',
  傳輸中斷: 'Transfer interrupted',
  無法儲存附件: 'Could not save attachment',
  已有未完成的上傳: 'Another upload is pending',
  找不到收件人: 'Recipient not found',
  請重新加入: 'Please rejoin',
  '上傳已過期，請重新傳送': 'Upload expired. Please resend.',
  正在寫入: 'Writing file',
  不支援: 'Unsupported request',
  來源不符: 'Origin mismatch',
  '僅限主機在 localhost 開房': 'Only the host can create a room on localhost',
  '房間已開啟，請重新整理': 'Room already open. Refresh the page.',
  請等候主機開房: 'Waiting for the host to open the room',
  '錯誤次數過多，請稍後再試（最多 60 秒）': 'Too many attempts. Wait up to 60 seconds.',
  'PIN 不正確': 'Incorrect PIN',
  房間已滿: 'Room full',
  '請使用 1 至 24 字的名稱': 'Enter a name with 1–24 characters',
  這個名稱已使用: 'Name taken',
  僅限開房者: 'Host only',
  請確認清理: 'Confirm removal',
  '正在傳輸檔案或清理中，請稍後再試': 'A transfer or cleanup is in progress. Try again later.',
  '附件已變更，請重新開啟清理視窗': 'Files changed. Reopen the cleanup dialog.',
  '請提供 PIN 欄位': 'PIN field missing',
  請再次確認結束房間: 'Confirm closing the room',
  無效的區網網址: 'Invalid LAN address',
  '傳送太快，請稍候': 'Sending too quickly. Please wait.',
  '請輸入 1 至 5000 字': 'Enter 1–5000 characters',
  附件不存在或已過期: 'Attachment missing or expired',
  正在清理附件: 'Clearing files',
  找不到頁面: 'Page not found',
  請求失敗: 'Request failed',
}
let english = false
try {
  english = localStorage.getItem('lan-language') === 'en'
} catch {}
function tr(key) {
  return english && Object.hasOwn(translations, key) ? translations[key] : key
}
const initial = []
const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
while (walker.nextNode()) {
  const node = walker.currentNode,
    key = node.nodeValue
  if (Object.hasOwn(translations, key)) initial.push(() => (node.nodeValue = tr(key)))
}
for (const n of document.querySelectorAll('[title],[placeholder],[aria-label]')) {
  for (const a of ['title', 'placeholder', 'aria-label']) {
    const key = n.getAttribute(a)
    if (key) initial.push(() => n.setAttribute(a, tr(key)))
  }
}
function translateUI() {
  document.documentElement.lang = english ? 'en' : 'zh-Hant'
  for (const render of initial) render()
  for (const btn of document.querySelectorAll('.lang'))
    btn.textContent = english ? '繁中' : 'English'
  if (me && members.size) {
    const bottom = feed.scrollHeight - feed.scrollTop - feed.clientHeight
    sidebar()
    redraw()
    status(ready)
    feed.scrollTop = feed.scrollHeight - feed.clientHeight - bottom
  }
  for (const box of document.querySelectorAll('.meter')) box.translateMeter()
}
for (const btn of document.querySelectorAll('.lang'))
  btn.onclick = () => {
    english = !english
    try {
      localStorage.setItem('lan-language', english ? 'en' : 'zh')
    } catch {}
    translateUI()
    if (!me && joinState) {
      $('#error').textContent = ''
      showJoin(joinState, true)
    } else if (join.open) {
      $('#join h1').textContent = tr('修改暱稱')
      $('#join p').textContent = tr('所有成員都會看到新名稱。按 Esc 取消。')
      $('.primary').textContent = tr('儲存')
    }
  }
translateUI()
start()
