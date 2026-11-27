/**
 * toolbox-nas web app: Fastify JSON API + single-page dashboard.
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { WIDGET_HOST_CSS } from '@toolbox/widgets'
import type { Services } from './services.js'

const PAGE = `<!doctype html>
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
  @media (forced-colors: active) { :where(button):focus-visible { outline: 2px solid Highlight; } }
  h1 { font-size: 20px; font-weight: 600; letter-spacing: -.02em; margin: 0 0 4px; }
  .muted { color: var(--muted); font-size: 12px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 16px; margin-top: 20px; align-items: start; }
  .card { padding: 18px; border: 1px solid var(--border-soft); border-radius: var(--family-radius-card); background: var(--family-glass-sheen), linear-gradient(180deg, var(--panel), var(--panel-2)); box-shadow: var(--family-glass-shadow); }
  .card h2 { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin: 0 0 12px; font-size: 11px; font-weight: 600; letter-spacing: .1em; text-transform: uppercase; color: var(--muted); }
  pre { max-height: 280px; margin: 0; overflow: auto; white-space: pre-wrap; word-break: break-word; font: 12px/1.6 var(--family-mono); color: var(--muted); }
  button { min-height: 36px; margin-top: 12px; padding: 0 14px; border: 1px solid var(--border); border-radius: var(--family-radius-control); background: var(--family-glass-sheen), var(--panel-raised); color: var(--text); cursor: pointer; transition: border-color var(--family-duration) var(--family-ease), color var(--family-duration) var(--family-ease); }
  button:hover { border-color: var(--accent); color: var(--accent); }
  textarea { width: 100%; min-height: 90px; margin-top: 12px; padding: 10px 12px; border: 1px solid var(--border-soft); border-radius: var(--family-radius-control); background: var(--bg); color: var(--text); font: 12px/1.5 var(--family-mono); }
  .hidden { display: none !important; }
  /* Widget host: glued stage on the left, vertical tool rail on the right. */
  .nas-body { height: 100%; }
  .nas-body .host-screen { padding: 24px 24px 32px; }
  .nas-body .rail-tool { margin-top: 0; background: transparent; font-size: 16px; line-height: 1; }
  .rail-actions { gap: 8px; padding-bottom: 4px; }
</style>
</head>
<body>
  <div class="app-body mode-host nas-body">
    <main class="content">
      <div class="host-screen">
        <h1>toolbox-nas</h1>
        <div class="muted">NAS companion · shares widgets with Toolbox and toolbox-mcp</div>
        <div class="grid">
          <div class="card" id="card-crypto"><h2>Crypto watch</h2><pre id="crypto">…</pre><button onclick="act('/api/crypto/refresh', 'crypto')">Refresh prices</button></div>
          <div class="card" id="card-gmail"><h2>Gmail announcer</h2><pre id="gmail">…</pre><button onclick="act('/api/gmail/check', 'gmail')">Check inbox</button></div>
          <div class="card" id="card-resource"><h2>Resource monitor</h2><pre id="resource">…</pre><button onclick="act('/api/system/stats', 'resource')">Refresh stats</button></div>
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
async function api(path, options = {}) {
  let token = sessionStorage.getItem('toolbox-nas-token') || ''
  for (let attempt = 0; attempt < 2; attempt++) {
    if (!token) token = prompt('Enter the Toolbox NAS access token shown at startup:') || ''
    if (!token) throw new Error('Access token required')
    const res = await fetch(path, { ...options, headers: { ...options.headers, Authorization: 'Bearer ' + token } })
    if (res.status !== 401) { sessionStorage.setItem('toolbox-nas-token', token); return res }
    sessionStorage.removeItem('toolbox-nas-token'); token = ''
  }
  throw new Error('Access token was not accepted')
}
async function act(path, target) {
  const res = await api(path, { method: 'POST' })
  document.getElementById(target).textContent = JSON.stringify(await res.json(), null, 2)
}
async function exportBundle() {
  const res = await api('/api/widgets/export')
  document.getElementById('bundle').textContent = await res.text()
}
async function importBundle() {
  const raw = document.getElementById('importBox').value
  const res = await api('/api/widgets/import', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: raw })
  document.getElementById('importResult').textContent = JSON.stringify(await res.json(), null, 2)
}
async function boot() {
  const res = await api('/api/overview')
  const data = await res.json()
  document.getElementById('crypto').textContent = JSON.stringify(data.crypto, null, 2)
  document.getElementById('gmail').textContent = JSON.stringify(data.gmail, null, 2)
  document.getElementById('resource').textContent = JSON.stringify(data.resource, null, 2)
  exportBundle()
  showScreen('overview')
}
boot()
</script>
</body>
</html>`

export function buildApp(services: Services, options: { token?: string; host?: string; port?: number; tls?: { key: Buffer; cert: Buffer } } = {}): FastifyInstance {
  const app = Fastify({ logger: false, ...(options.tls ? { https: options.tls } : {}) })
  const token = options.token ?? randomBytes(32).toString('hex')
  const allowed = new Set(['127.0.0.1', 'localhost', '[::1]', ...(options.host ? [options.host.toLowerCase()] : [])])
  app.addHook('onRequest', async (request, reply) => {
    let target: URL
    try { target = new URL((options.tls ? 'https://' : 'http://') + request.headers.host) } catch { return reply.code(403).send({ error: 'Forbidden host' }) }
    if (!allowed.has(target.hostname.toLowerCase()) || (options.port !== undefined && Number(target.port || (options.tls ? 443 : 80)) !== options.port)) return reply.code(403).send({ error: 'Forbidden host' })
    const origin = request.headers.origin
    const site = request.headers['sec-fetch-site']
    if ((origin && origin !== target.origin) || (site && site !== 'same-origin' && site !== 'none')) return reply.code(403).send({ error: 'Forbidden origin' })
    if (request.url.split('?')[0].startsWith('/api/')) {
      const supplied = request.headers.authorization?.replace(/^Bearer /, '') ?? ''
      const candidate = Buffer.from(supplied), expected = Buffer.from(token)
      if (candidate.length !== expected.length || !timingSafeEqual(candidate, expected)) return reply.code(401).send({ error: 'Access token required' })
    }
  })

  app.get('/', async (_req, reply) => {
    reply.type('text/html; charset=utf-8')
    return PAGE
  })

  app.get('/api/overview', async () => ({
    crypto: services.crypto,
    gmail: services.gmail,
    resource: await services.resourceStats()
  }))

  // crypto-watch
  app.post('/api/crypto/refresh', async () => services.cryptoRefresh())
  app.post('/api/crypto/watchlist', async (request) =>
    services.cryptoSetWatchlist((request.body as { watchlist?: unknown })?.watchlist)
  )
  app.get('/api/crypto/series', async (request) => {
    const query = request.query as { id?: string; days?: string }
    return services.cryptoSeries(query.id, Number(query.days))
  })

  // gmail-announcer
  app.get('/api/gmail', async () => services.gmail)
  app.post('/api/gmail/check', async () => services.gmailCheck())
  app.post('/api/gmail/connect', async (request) => services.gmailConnect(request.body))
  app.post('/api/gmail/disconnect', async () => services.gmailDisconnect())

  // resource-monitor
  app.get('/api/system/stats', async () => services.resourceStats())
  app.get('/api/system/processes', async () => services.resourceProcesses())

  // portable widgets
  app.get('/api/widgets/export', async (_req, reply) => {
    reply.type('application/json; charset=utf-8')
    return services.exportWidgets()
  })
  app.post('/api/widgets/import', async (request) => services.importWidgets(request.body))

  return app
}
