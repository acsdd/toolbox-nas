/**
 * toolbox-nas dashboard: one served page, styled by the family foundation.
 * Owned by the dashboard track; the API surface lives in server.ts.
 */
import { WIDGET_HOST_CSS } from '@toolbox/widgets'

export const DASHBOARD_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<link rel="icon" href="data:," />
<title>toolbox-nas</title>
<style>
${WIDGET_HOST_CSS}
  /* Toolbox family foundation (brand-assets/family-ui), embedded because this
     dashboard is a single served page. NAS keeps its blue identity. */
  :root {
    color-scheme: dark;
    --family-font: 'Segoe UI Variable Text', 'Segoe UI', system-ui, sans-serif;
    --family-mono: 'Cascadia Mono', ui-monospace, Consolas, 'IBM Plex Mono', monospace;
    --family-radius-control: 10px;
    --family-radius-card: 18px;
    --family-radius-feature: 24px;
    --family-duration: 160ms;
    --family-ease: cubic-bezier(.2, .7, .2, 1);
    --family-glass-shine: 16%;
    --family-glass-sheen: linear-gradient(155deg, color-mix(in srgb, white var(--family-glass-shine), transparent), transparent 56%);
    --family-glass-edge: inset 0 1px 0 color-mix(in srgb, white max(20%, var(--family-glass-shine)), transparent), inset 0 -1px 0 #00000012;
    --family-glass-shadow: var(--family-glass-edge), 0 6px 20px #0000001c;
    --bg: #101219; --panel: #191c26; --panel-2: #151821; --panel-raised: #232735;
    --border: #3d4356; --border-soft: #2a2f3e;
    --text: #f2f3fa; --muted: #b0b6ca; --dim: #989fb5;
    --accent: #73b5ee; --action-text: #082033;
    --family-focus: var(--accent);
    --family-selection: color-mix(in srgb, var(--accent) 32%, transparent);
  }
  :root[data-theme="day"] {
    color-scheme: light;
    --bg: #f5f6fb; --panel: #ffffff; --panel-2: #f7f8fc; --panel-raised: #eaeef9;
    --border: #b2bad0; --border-soft: #dce0ec;
    --text: #202536; --muted: #535e78; --dim: #606b82;
    --accent: #2f6e9e; --action-text: #ffffff;
    --family-glass-edge: inset 0 1px 0 #fffffff2, inset 0 -1px 0 #22224d0d;
  }
  * { box-sizing: border-box; }
  body { margin: 0; height: 100vh; overflow: hidden; color: var(--text); background: radial-gradient(ellipse at 85% 0%, color-mix(in srgb, var(--accent) 10%, transparent), transparent 52%), var(--bg); font: 13px/1.5 var(--family-font); -webkit-font-smoothing: antialiased; }
  :where(button, input, select, textarea) { font: inherit; }
  :where(button, textarea):focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; }
  ::selection { background: var(--family-selection); }
  @media (prefers-reduced-motion: reduce) { *, *::before, *::after { animation: none !important; transition: none !important; } }
  @media (forced-colors: active) { :is(button, input, select, textarea):focus-visible { outline-color: Highlight !important; } }
  h1 { font-size: 20px; font-weight: 600; letter-spacing: -.02em; margin: 0 0 4px; }
  .muted { color: var(--muted); font-size: 12px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 300px), 1fr)); gap: 16px; margin-top: 20px; align-items: start; }
  .card { padding: 18px; border: 1px solid var(--border-soft); border-radius: var(--family-radius-card); background: var(--family-glass-sheen), linear-gradient(180deg, var(--panel), var(--panel-2)); box-shadow: var(--family-glass-shadow); }
  .card h2 { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin: 0 0 12px; font-size: 11px; font-weight: 600; letter-spacing: .1em; text-transform: uppercase; color: var(--muted); }
  pre { max-height: 280px; margin: 0; overflow: auto; white-space: pre-wrap; word-break: break-word; font: 12px/1.6 var(--family-mono); color: var(--muted); }
  button { min-height: 36px; margin-top: 12px; padding: 0 14px; border: 1px solid var(--border); border-radius: var(--family-radius-control); background: var(--family-glass-sheen), var(--panel-raised); color: var(--text); cursor: pointer; transition: border-color var(--family-duration) var(--family-ease), color var(--family-duration) var(--family-ease); }
  button:hover { border-color: var(--accent); color: var(--accent); }
  textarea { width: 100%; min-height: 90px; margin-top: 12px; padding: 10px 12px; border: 1px solid var(--border-soft); border-radius: var(--family-radius-control); background: var(--bg); color: var(--text); font: 12px/1.5 var(--family-mono); }
  .hidden { display: none !important; }
  /* Widget host: glued stage on the left, vertical tool rail on the right. */
  .nas-body { height: 100%; }
  .nas-body > .content { display: flex; flex-direction: column; min-height: 0; }
  .nas-body .host-screen { flex: 1 1 auto; min-height: 0; height: auto; padding: 24px 24px 32px; }
  .nas-body .rail-tool { margin-top: 0; font-size: 16px; line-height: 1; }
  .nas-body .rail-tool:not(.active):not(:hover) { background: transparent; }
  .rail-actions { gap: 8px; padding-bottom: 4px; }
  /* Token panel (M3): the token is entered inline, never through a dialog. */
  .token-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 10px 12px; margin: 16px 24px 0; border: 1px solid var(--border-soft); border-radius: var(--family-radius-control); background: var(--family-glass-sheen), var(--panel-2); }
  .token-bar label { font-size: 11px; letter-spacing: .1em; text-transform: uppercase; color: var(--muted); }
  .token-bar input { flex: 1 1 220px; min-width: 180px; padding: 8px 10px; border: 1px solid var(--border-soft); border-radius: var(--family-radius-control); background: var(--bg); color: var(--text); font: 12px/1.4 var(--family-mono); }
  .token-bar input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .token-bar button { margin-top: 0; }
  .banner { display: none; margin: 12px 24px 0; padding: 10px 12px; border-left: 3px solid #e0564f; border-radius: var(--family-radius-control); background: color-mix(in srgb, #e0564f 12%, transparent); color: var(--text); }
  .banner.show { display: block; }
  [aria-busy="true"] { opacity: .6; cursor: progress; }
  button:disabled { opacity: .55; cursor: progress; }
  /* Inline editors: one labelled field group per card control. */
  .field { display: grid; gap: 6px; margin-bottom: 12px; }
  .field label { font-size: 11px; text-transform: uppercase; letter-spacing: .1em; color: var(--muted); }
  .field input { padding: 8px 10px; border: 1px solid var(--border-soft); border-radius: var(--family-radius-control); background: var(--bg); color: var(--text); font: 12px/1.4 var(--family-mono); }
  .field select { padding: 8px 10px; border: 1px solid var(--border-soft); border-radius: var(--family-radius-control); background: var(--bg); color: var(--text); font: inherit; }
  .field button { margin-top: 4px; }
  :where(input, select):focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .sparks { display: grid; gap: 10px; margin-top: 12px; }
  .spark { display: grid; grid-template-columns: 90px 1fr auto; gap: 10px; align-items: center; }
  .spark svg { width: 100%; height: 42px; display: block; }
  .spark svg.empty { opacity: .35; }
  .rows { width: 100%; border-collapse: collapse; margin-top: 12px; font: 12px/1.6 var(--family-mono); }
  .rows caption { text-align: left; margin-bottom: 6px; font-size: 11px; letter-spacing: .1em; text-transform: uppercase; color: var(--muted); }
  .rows th { text-align: left; font-size: 11px; letter-spacing: .08em; text-transform: uppercase; color: var(--muted); border-bottom: 1px solid var(--border-soft); padding: 4px 6px; }
  .rows td { padding: 4px 6px; border-bottom: 1px solid var(--border-soft); color: var(--text); }
  .mail-list { list-style: none; margin: 12px 0 0; padding: 0; display: grid; gap: 6px; }
  .mail-list li { display: grid; gap: 2px; padding: 8px 10px; border: 1px solid var(--border-soft); border-radius: var(--family-radius-control); background: var(--panel-2); }
  .mail-list .from { font-size: 11px; color: var(--muted); }
  .switch { display: inline-flex; align-items: center; gap: 8px; margin-top: 12px; font-size: 12px; color: var(--muted); }
  .switch input { width: 16px; height: 16px; accent-color: var(--accent); }
</style>
</head>
<body>
  <div class="app-body mode-host nas-body">
    <main class="content">
      <div class="token-bar" id="tokenBar" role="region" aria-label="Access token">
        <label for="tokenInput">Access token</label>
        <input id="tokenInput" type="password" autocomplete="off" spellcheck="false" placeholder="from the daemon startup line or TOOLBOX_NAS_TOKEN" />
        <button id="tokenSave" type="button">Use token</button>
        <span id="tokenState" class="muted" aria-live="polite"></span>
      </div>
      <div class="banner" id="banner" role="alert" aria-live="assertive"></div>
      <div class="host-screen">
        <h1>toolbox-nas</h1>
        <div class="muted">NAS companion · shares widgets with Toolbox and toolbox-mcp</div>
        <div class="grid">
          <div class="card" id="card-crypto">
            <h2>Crypto watch</h2>
            <div class="field">
              <label for="watchlistInput">Watchlist (comma separated coin ids)</label>
              <input id="watchlistInput" type="text" spellcheck="false" />
              <button id="saveWatchlist" type="button" onclick="saveWatchlist()">Apply watchlist</button>
              <label for="seriesRange">History range</label>
              <select id="seriesRange">
                <option value="1">24 hours</option><option value="7" selected>7 days</option><option value="30">30 days</option><option value="90">90 days</option>
              </select>
            </div>
            <div id="sparklines" class="sparks" aria-live="polite"></div>
            <pre id="crypto">…</pre>
            <button id="cryptoRefresh" type="button" onclick="act('/api/crypto/refresh', 'crypto', 'cryptoRefresh')">Refresh prices</button>
          </div>
          <div class="card" id="card-gmail">
            <h2>Gmail announcer</h2>
            <div class="field">
              <label for="gmailEmail">Address</label>
              <input id="gmailEmail" type="email" autocomplete="username" spellcheck="false" />
              <label for="gmailPassword">App password (16 characters)</label>
              <input id="gmailPassword" type="password" autocomplete="one-time-code" />
              <button id="connectBtn" type="button" onclick="connectGmail()">Connect Gmail</button>
              <button id="disconnectBtn" type="button" onclick="disconnectGmail()">Disconnect</button>
            </div>
            <div class="muted" id="gmailStatus" aria-live="polite"></div>
            <ul id="gmailList" class="mail-list" aria-label="Recent messages"></ul>
            <pre id="gmail">…</pre>
            <button id="gmailCheckBtn" type="button" onclick="act('/api/gmail/check', 'gmail', 'gmailCheckBtn')">Check inbox</button>
          </div>
          <div class="card" id="card-resource">
            <h2>Resource monitor</h2>
            <pre id="resource">…</pre>
            <label class="switch"><input id="autoRefresh" type="checkbox" /> Auto refresh (60s)</label>
            <table id="processTable" class="rows">
              <caption class="muted">Top processes</caption>
              <thead><tr><th scope="col">PID</th><th scope="col">Name</th><th scope="col">CPU %</th><th scope="col">Memory</th></tr></thead>
              <tbody></tbody>
            </table>
            <button id="processRefresh" type="button" onclick="loadProcesses()">Refresh processes</button>
            <button id="resourceStatsBtn" type="button" onclick="act('/api/system/stats', 'resource', 'resourceStatsBtn')">Refresh stats</button>
          </div>
          <div class="card" id="card-bundle">
            <h2>Widget bundle</h2>
            <pre id="bundle">…</pre>
            <button onclick="exportBundle()">Export widgets</button>
            <textarea id="importBox" placeholder='Paste a bundle from Toolbox or toolbox-mcp, then press Import'></textarea>
            <button onclick="importBundle()">Import bundle</button>
            <pre id="importResult"></pre>
          </div>
        </div>
      </div>
    </main>
    <nav class="tool-rail" aria-label="Widgets">
      <div class="rail-tools">
        <button class="rail-tool active" data-scr="overview" title="Overview" aria-label="Overview" aria-pressed="true">▣</button>
        <button class="rail-tool" data-scr="crypto" title="Crypto watch" aria-label="Crypto watch" aria-pressed="false">⌁</button>
        <button class="rail-tool" data-scr="gmail" title="Gmail announcer" aria-label="Gmail announcer" aria-pressed="false">@</button>
        <button class="rail-tool" data-scr="resource" title="Resource monitor" aria-label="Resource monitor" aria-pressed="false">▤</button>
        <button class="rail-tool" data-scr="bundle" title="Widget bundle" aria-label="Widget bundle" aria-pressed="false">⇄</button>
      </div>
      <div class="rail-actions">
        <button class="rail-tool" id="themeToggle" title="Switch to day theme" aria-label="Switch to day theme" aria-pressed="false">☀</button>
      </div>
    </nav>
  </div>
<script>
const SCREENS = ['crypto', 'gmail', 'resource', 'bundle']
const THEME_KEY = 'toolbox.nas.appearance.theme'
const state = { crypto: null }
let sparkRun = 0
function showScreen(id) {
  for (const s of SCREENS) {
    document.getElementById('card-' + s).classList.toggle('hidden', id !== 'overview' && id !== s)
  }
  document.querySelectorAll('.rail-tools .rail-tool').forEach((b) => {
    const on = b.dataset.scr === id
    b.classList.toggle('active', on)
    b.setAttribute('aria-pressed', String(on))
  })
}
document.querySelectorAll('.rail-tools .rail-tool').forEach((b) => b.addEventListener('click', () => showScreen(b.dataset.scr)))
const themeButton = document.getElementById('themeToggle')
function applyTheme(theme) {
  const light = theme === 'day'
  document.documentElement.dataset.theme = light ? 'day' : 'night'
  const label = light ? 'Switch to night theme' : 'Switch to day theme'
  themeButton.textContent = light ? '☾' : '☀'
  themeButton.title = label
  themeButton.setAttribute('aria-label', label)
  themeButton.setAttribute('aria-pressed', String(light))
  try { localStorage.setItem(THEME_KEY, light ? 'day' : 'night') } catch {}
}
themeButton.addEventListener('click', () => applyTheme(document.documentElement.dataset.theme === 'day' ? 'night' : 'day'))
try { applyTheme(localStorage.getItem(THEME_KEY) === 'day' ? 'day' : 'night') } catch { applyTheme('night') }
const TOKEN_KEY = 'toolbox-…oken'
const ERROR_COLOR = '#e0564f'
function storedToken() {
  try { return sessionStorage.getItem(TOKEN_KEY) || localStorage.getItem(TOKEN_KEY) || '' } catch { return '' }
}
let token = storedToken()
function setTokenState(text, bad) {
  const el = document.getElementById('tokenState')
  el.textContent = text
  el.className = 'muted'
  el.style.color = bad ? ERROR_COLOR : ''
}
function banner(message) {
  const el = document.getElementById('banner')
  el.textContent = message || ''
  el.classList.toggle('show', Boolean(message))
}
async function api(path, options = {}) {
  if (!token) throw new Error('Enter the access token first.')
  const res = await fetch(path, { ...options, headers: { ...options.headers, Authorization: 'Bearer ' + token } })
  if (res.status === 401) { setTokenState('Token rejected.', true); throw new Error('Token rejected — paste the startup token.') }
  if (res.status === 429) { setTokenState('Too many attempts, wait a minute.', true); throw new Error('Rate limited — retry in a minute.') }
  setTokenState('Token accepted.', false)
  return res
}
async function json(path, options) {
  const res = await api(path, options)
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(errorMessage(data, res.status))
  return data
}
/** Track A owns the server error shape; read it defensively so this page works either way. */
function errorMessage(data, status) {
  const error = data && data.error
  if (error && typeof error === 'object') return error.message || error.code || ('Request failed (' + status + ')')
  if (typeof error === 'string' && error) return error
  return 'Request failed (' + status + ')'
}
async function safe(run) {
  try { await run() } catch (error) { banner(error && error.message ? error.message : String(error)); return }
  banner('')
}
async function busy(id, run) {
  const button = document.getElementById(id)
  if (button) { button.setAttribute('aria-busy', 'true'); button.disabled = true }
  try { await run() } finally {
    if (button) { button.removeAttribute('aria-busy'); button.disabled = false }
  }
}
async function act(path, target, buttonId) {
  const run = async () => {
    const data = await json(path, { method: 'POST' })
    if (target === 'crypto') renderCrypto(data)
    else if (target === 'gmail') renderGmail(data)
    else if (target === 'resource') renderResource(data)
    else document.getElementById(target).textContent = JSON.stringify(data, null, 2)
  }
  await safe(buttonId ? () => busy(buttonId, run) : run)
}
async function exportBundle() {
  await safe(async () => {
    const res = await api('/api/widgets/export')
    if (!res.ok) throw new Error('Export failed (' + res.status + ')')
    document.getElementById('bundle').textContent = await res.text()
  })
}
async function importBundle() {
  await safe(async () => {
    const raw = document.getElementById('importBox').value
    const data = await json('/api/widgets/import', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: raw })
    document.getElementById('importResult').textContent = JSON.stringify(data, null, 2)
  })
}
async function boot() {
  await safe(async () => {
    const data = await json('/api/overview')
    renderCrypto(data.crypto)
    renderGmail(data.gmail)
    renderResource(data.resource)
    await exportBundle()
    await loadProcesses()
    showScreen('overview')
    if (!booted) { booted = true; applyAuto() }
  })
}
let booted = false
function renderCrypto(value) {
  if (!value) return
  state.crypto = value
  document.getElementById('crypto').textContent = JSON.stringify(value, null, 2)
  const input = document.getElementById('watchlistInput')
  if (Array.isArray(value.watchlist) && document.activeElement !== input) input.value = value.watchlist.join(', ')
  renderSparks(value)
}
function slug(value) { return String(value).toLowerCase().replace(/[^a-z0-9_-]+/g, '-') }
function pointValue(point) { return Array.isArray(point) ? Number(point[1]) : Number(point && point.p) }
/** Price history as an SVG polyline point list; accepts [t,p] pairs or {t,p} objects. */
function sparkPath(points, width, height) {
  const list = Array.isArray(points) ? points : []
  const w = width || 160, h = height || 42
  const ys = list.map(pointValue).filter((n) => Number.isFinite(n))
  if (ys.length < 2) return ''
  const min = Math.min.apply(null, ys), max = Math.max.apply(null, ys), span = (max - min) || 1
  return list.map((point, index) => {
    const x = (index / Math.max(list.length - 1, 1)) * w
    const y = h - ((pointValue(point) - min) / span) * (h - 4) - 2
    return x.toFixed(1) + ',' + y.toFixed(1)
  }).join(' ')
}
async function saveWatchlist() {
  await safe(() => busy('saveWatchlist', async () => {
    const watchlist = document.getElementById('watchlistInput').value.split(',').map((s) => s.trim()).filter(Boolean)
    const data = await json('/api/crypto/watchlist', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ watchlist })
    })
    renderCrypto(data)
    await renderSparks(data)
  }))
}
async function renderSparks(cryptoState) {
  const box = document.getElementById('sparklines')
  if (!box || !cryptoState) return
  const run = ++sparkRun
  const days = document.getElementById('seriesRange').value
  box.innerHTML = ''
  for (const coin of (cryptoState.coins || []).slice(0, 6)) {
    const row = document.createElement('div')
    row.className = 'spark'
    const label = document.createElement('span')
    label.className = 'muted'
    label.textContent = String(coin.symbol || coin.id || '').toUpperCase()
    const price = document.createElement('span')
    price.textContent = coin.price == null ? '—' : '$' + coin.price
    const plot = document.createElement('div')
    plot.innerHTML = '<svg id="spark-' + slug(coin.id) + '" viewBox="0 0 160 42" preserveAspectRatio="none" role="img" aria-label="Price history for ' + slug(coin.id) + '"><polyline fill="none" stroke="var(--accent)" stroke-width="1.5" points=""></polyline></svg>'
    row.appendChild(label)
    row.appendChild(plot)
    row.appendChild(price)
    box.appendChild(row)
    let series = null
    try {
      series = await json('/api/crypto/series?id=' + encodeURIComponent(String(coin.id)) + '&days=' + days)
    } catch (error) {
      if (run === sparkRun) price.title = error && error.message ? error.message : 'History unavailable'
    }
    if (run !== sparkRun) return
    const points = sparkPath(series && series.points)
    if (!points) { plot.querySelector('svg').classList.add('empty'); continue }
    plot.querySelector('polyline').setAttribute('points', points)
  }
}
document.getElementById('seriesRange').addEventListener('change', () => renderSparks(state.crypto))
function renderGmail(value) {
  if (!value) return
  document.getElementById('gmail').textContent = JSON.stringify(value, null, 2)
  const status = document.getElementById('gmailStatus')
  status.textContent = value.configured
    ? 'Connected as ' + value.email + ' · ' + (value.unread || 0) + ' unread'
    : 'Not connected — add a Gmail address and an app password.'
  if (value.error) { status.textContent = 'Gmail: ' + value.error; status.style.color = ERROR_COLOR } else { status.style.color = '' }
  const list = document.getElementById('gmailList')
  list.innerHTML = ''
  for (const message of (value.messages || []).slice(0, 20)) {
    const item = document.createElement('li')
    const subject = document.createElement('div')
    subject.textContent = message.subject || '(no subject)'
    const from = document.createElement('div')
    from.className = 'from'
    from.textContent = [message.from, message.date].filter(Boolean).join(' · ')
    item.appendChild(subject)
    item.appendChild(from)
    list.appendChild(item)
  }
  if (!list.children.length) {
    const item = document.createElement('li')
    item.textContent = value.configured ? 'No recent messages fetched yet.' : 'Connect an account to list messages.'
    list.appendChild(item)
  }
}
async function connectGmail() {
  await safe(() => busy('connectBtn', async () => {
    const email = document.getElementById('gmailEmail').value.trim()
    const password = document.getElementById('gmailPassword').value
    if (!email || !password) throw new Error('Enter the address and its 16-character app password.')
    const data = await json('/api/gmail/connect', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password })
    })
    document.getElementById('gmailPassword').value = ''
    renderGmail(data)
  }))
}
async function disconnectGmail() {
  await safe(() => busy('disconnectBtn', async () => {
    renderGmail(await json('/api/gmail/disconnect', { method: 'POST' }))
  }))
}
async function loadProcesses() {
  await safe(() => busy('processRefresh', async () => {
    const rows = await json('/api/system/processes')
    const body = document.querySelector('#processTable tbody')
    body.innerHTML = ''
    for (const row of (Array.isArray(rows) ? rows : []).slice(0, 15)) {
      const memory = row.memoryMb == null ? row.memMb : row.memoryMb
      const tr = document.createElement('tr')
      for (const value of [row.pid, row.name, row.cpu == null ? '—' : row.cpu, memory == null ? '—' : memory + ' MB']) {
        const td = document.createElement('td')
        td.textContent = String(value)
        tr.appendChild(td)
      }
      body.appendChild(tr)
    }
    if (!body.children.length) {
      const tr = document.createElement('tr')
      const td = document.createElement('td')
      td.colSpan = 4
      td.textContent = 'Process reporting is off in the resource widget settings.'
      tr.appendChild(td)
      body.appendChild(tr)
    }
  }))
}
function renderResource(value) {
  if (!value) return
  document.getElementById('resource').textContent = JSON.stringify(value, null, 2)
}
const AUTOREFRESH_KEY = 'toolbox.nas.autorefresh'
const AUTOREFRESH_MS = 60000
let timer = null
function applyAuto() {
  const toggle = document.getElementById('autoRefresh')
  const on = toggle.checked
  try { localStorage.setItem(AUTOREFRESH_KEY, on ? '1' : '0') } catch {}
  if (timer) clearInterval(timer)
  timer = on ? setInterval(() => { boot() }, AUTOREFRESH_MS) : null
}
try { document.getElementById('autoRefresh').checked = localStorage.getItem(AUTOREFRESH_KEY) === '1' } catch {}
document.getElementById('autoRefresh').addEventListener('change', applyAuto)
function submitToken() {
  const input = document.getElementById('tokenInput')
  const value = input.value.trim()
  if (!value) { setTokenState('Paste a token first.', true); return }
  token = value
  try { sessionStorage.setItem(TOKEN_KEY, token) } catch {}
  input.value = ''
  setTokenState('Token stored for this tab.', false)
  boot()
}
document.getElementById('tokenSave').addEventListener('click', submitToken)
document.getElementById('tokenInput').addEventListener('keydown', (event) => { if (event.key === 'Enter') submitToken() })
if (token) {
  setTokenState('Token loaded from this tab.', false)
  boot()
} else {
  setTokenState('Enter the access token to load the dashboard.', true)
}
</script>
</body>
</html>`
