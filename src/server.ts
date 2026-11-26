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
<title>toolbox-nas</title>
<style>
${WIDGET_HOST_CSS}
  :root { color-scheme: dark; --bg: #0d1117; --card: #161b22; --border: #30363d; --text: #e6edf3; --muted: #8b949e; --accent: #3fb950; --border-soft: #30363d; }
  * { box-sizing: border-box; }
  body { margin: 0; height: 100vh; overflow: hidden; background: var(--bg); color: var(--text); font: 14px/1.5 system-ui, sans-serif; }
  h1 { font-size: 18px; margin: 0 0 4px; }
  .muted { color: var(--muted); font-size: 12px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 12px; margin-top: 16px; }
  .card { background: var(--card); border: 1px solid var(--border); border-radius: 8px; padding: 14px; }
  .card h2 { font-size: 13px; margin: 0 0 10px; text-transform: uppercase; letter-spacing: 0.06em; color: var(--muted); }
  pre { white-space: pre-wrap; word-break: break-word; margin: 0; font-size: 12px; max-height: 280px; overflow: auto; }
  button { margin-top: 10px; padding: 6px 12px; border: 1px solid var(--border); border-radius: 6px; background: #21262d; color: var(--text); cursor: pointer; }
  button:hover { border-color: var(--accent); }
  textarea { width: 100%; min-height: 90px; margin-top: 10px; background: #0d1117; color: var(--text); border: 1px solid var(--border); border-radius: 6px; font: 12px/1.4 monospace; }
  .hidden { display: none !important; }
  /* Widget host: glued stage on the left, vertical tool rail on the right. */
  .nas-body { height: 100%; }
  .nas-body .host-screen { padding: 20px 22px 26px; }
  .nas-body .tool-rail { background: linear-gradient(180deg, #161b22, #0d1117); }
  .nas-body .rail-tool { margin-top: 0; background: transparent; font-size: 16px; line-height: 1; }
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
        <button class="rail-tool active" data-scr="overview" title="Overview" aria-label="Overview">▣</button>
        <button class="rail-tool" data-scr="crypto" title="Crypto watch" aria-label="Crypto watch">⌁</button>
        <button class="rail-tool" data-scr="gmail" title="Gmail announcer" aria-label="Gmail announcer">@</button>
        <button class="rail-tool" data-scr="resource" title="Resource monitor" aria-label="Resource monitor">▤</button>
        <button class="rail-tool" data-scr="bundle" title="Widget bundle" aria-label="Widget bundle">⇄</button>
      </div>
    </nav>
  </div>
<script>
const SCREENS = ['crypto', 'gmail', 'resource', 'bundle']
function showScreen(id) {
  for (const s of SCREENS) {
    document.getElementById('card-' + s).classList.toggle('hidden', id !== 'overview' && id !== s)
  }
  document.querySelectorAll('.rail-tool').forEach((b) => b.classList.toggle('active', b.dataset.scr === id))
}
document.querySelectorAll('.rail-tool').forEach((b) => b.addEventListener('click', () => showScreen(b.dataset.scr)))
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
