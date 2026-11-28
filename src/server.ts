/**
 * toolbox-nas web app: Fastify JSON API + single-page dashboard.
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import type { Services } from './services.js'
import { DASHBOARD_HTML } from './dashboard.js'
import { APP_NAME, APP_VERSION } from './version.js'
import { ApiError, badRequest, errorBody, notFound, toApiError, tooMany } from './errors.js'

export type RouteModule = (app: FastifyInstance, services: Services) => void | Promise<void>

interface Bucket { fails: number; resetAt: number }

/** Per-source failed-token window. limit <= 0 disables tracking entirely so
 * loopback tests and local use are unaffected. */
function createThrottle(limit: number) {
  const buckets = new Map<string, Bucket>()
  const enabled = limit > 0
  return {
    blocked(key: string) {
      if (!enabled) return false
      const b = buckets.get(key)
      if (!b) return false
      if (b.resetAt < Date.now()) { buckets.delete(key); return false }
      return b.fails >= limit
    },
    fail(key: string) {
      if (!enabled) return
      const b = buckets.get(key) ?? { fails: 0, resetAt: Date.now() + 60_000 }
      b.fails += 1
      buckets.set(key, b)
    },
    pass(key: string) { buckets.delete(key) }
  }
}

/** Boundary check for list payloads; the empty case stays with the widget so
 * its message carries the route's stable code. */
function requireArray(value: unknown, label: string, max: number): unknown[] {
  if (!Array.isArray(value)) throw badRequest(`${label} must be an array`, 'VALIDATION')
  if (value.length > max) throw badRequest(`${label} accepts at most ${max} entries`, 'VALIDATION')
  return value
}

/** Translate widget-core validation failures into stable 4xx codes.
 * ApiErrors pass through untouched; generic errors become a safe 500. */
async function fromWidget<T>(run: () => Promise<T>, code: string): Promise<T> {
  try { return await run() }
  catch (cause) {
    if (cause instanceof ApiError) throw cause
    const mapped = toApiError(cause)
    if (mapped.code === 'VALIDATION') throw badRequest(mapped.message, code)
    throw mapped
  }
}

export function buildApp(services: Services, options: { token?: string; host?: string; port?: number; tls?: { key: Buffer; cert: Buffer }; routes?: RouteModule[]; maxAuthFailures?: number } = {}): FastifyInstance {
  const app = Fastify({ logger: false, ...(options.tls ? { https: options.tls } : {}) })
  const token = options.token ?? randomBytes(32).toString('hex')
  const startedAt = Date.now()
  const maxFailures = options.maxAuthFailures ?? (options.host && !['127.0.0.1', 'localhost', '::1'].includes(options.host.toLowerCase()) ? 10 : 0)
  const throttle = createThrottle(maxFailures)
  const allowed = new Set(['127.0.0.1', 'localhost', '[::1]', ...(options.host ? [options.host.toLowerCase()] : [])])
  app.addHook('onRequest', async (request, reply) => {
    let target: URL
    try { target = new URL((options.tls ? 'https://' : 'http://') + request.headers.host) } catch { return reply.code(403).send({ error: 'Forbidden host' }) }
    if (!allowed.has(target.hostname.toLowerCase()) || (options.port !== undefined && Number(target.port || (options.tls ? 443 : 80)) !== options.port)) return reply.code(403).send({ error: 'Forbidden host' })
    const origin = request.headers.origin
    const site = request.headers['sec-fetch-site']
    if ((origin && origin !== target.origin) || (site && site !== 'same-origin' && site !== 'none')) return reply.code(403).send({ error: 'Forbidden origin' })
    if (request.url.split('?')[0].startsWith('/api/')) {
      const source = request.headers['x-forwarded-for']?.toString().split(',')[0].trim() || request.ip || 'local'
      if (throttle.blocked(source)) return reply.code(429).send(errorBody(tooMany()))
      const supplied = request.headers.authorization?.replace(/^Bearer /, '') ?? ''
      const candidate = Buffer.from(supplied), expected = Buffer.from(token)
      if (candidate.length !== expected.length || !timingSafeEqual(candidate, expected)) {
        throttle.fail(source)
        return reply.code(401).send({ error: 'Access token required' })
      }
      throttle.pass(source)
    }
  })

  app.setErrorHandler((error, _request, reply) => {
    const apiError = toApiError(error)
    void reply.code(apiError.status).send(errorBody(apiError))
  })
  app.setNotFoundHandler((_request, reply) => {
    void reply.code(404).send(errorBody(notFound('No such NAS endpoint')))
  })

  app.get('/healthz', async () => ({
    status: 'ok', app: APP_NAME, version: APP_VERSION,
    widgets: ['crypto-watch', 'gmail-announcer', 'resource-monitor'],
    uptimeSec: Math.round((Date.now() - startedAt) / 1000),
    secure: Boolean(options.tls)
  }))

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
    fromWidget(
      async () => services.cryptoSetWatchlist(requireArray((request.body as { watchlist?: unknown })?.watchlist, 'watchlist', 25)),
      'WATCHLIST_EMPTY'
    )
  )
  app.get('/api/crypto/series', async (request) => {
    const query = request.query as { id?: string; days?: string }
    return fromWidget(() => services.cryptoSeries(query.id, Number(query.days)), 'SERIES_RANGE')
  })

  // gmail-announcer
  app.get('/api/gmail', async () => services.gmail)
  app.post('/api/gmail/check', async () => services.gmailCheck())
  app.post('/api/gmail/connect', async (request) => {
    const body = request.body as { email?: unknown; password?: unknown } | undefined
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw badRequest('Expected { email, password }', 'GMAIL_SETUP')
    return fromWidget(() => services.gmailConnect(body), 'GMAIL_SETUP')
  })
  app.post('/api/gmail/disconnect', async () => services.gmailDisconnect())

  // resource-monitor
  app.get('/api/system/stats', async () => services.resourceStats())
  app.get('/api/system/processes', async () => services.resourceProcesses())

  // portable widgets
  app.get('/api/widgets/export', async (_req, reply) => {
    reply.type('application/json; charset=utf-8')
    return services.exportWidgets()
  })
  app.post('/api/widgets/import', async (request) => fromWidget(() => services.importWidgets(request.body), 'BUNDLE_FORMAT'))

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
