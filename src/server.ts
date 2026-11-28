/**
 * toolbox-nas web app: Fastify JSON API + single-page dashboard.
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import type { Services } from './services.js'
import { DASHBOARD_HTML } from './dashboard.js'

export type RouteModule = (app: FastifyInstance, services: Services) => void | Promise<void>

export function buildApp(services: Services, options: { token?: string; host?: string; port?: number; tls?: { key: Buffer; cert: Buffer }; routes?: RouteModule[] } = {}): FastifyInstance {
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
    return DASHBOARD_HTML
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

  // Route modules may be async; Fastify awaits them during ready(), which every
  // caller (listen, inject) triggers, so buildApp itself stays synchronous.
  // Registered on `app` directly: app.register(fn) with a named/arity-2 function
  // would otherwise create an encapsulated prefix.
  if (options.routes?.length) {
    const modules = options.routes
    app.register(async (instance) => {
      for (const register of modules) await register(instance, services)
    })
  }

  return app
}
