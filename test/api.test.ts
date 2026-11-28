import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, it } from 'node:test'
import { createServices } from '../dist/services.js'
import { buildApp } from '../dist/server.js'

let home = ''

before(async () => {
  home = await mkdtemp(join(tmpdir(), 'toolbox-nas-test-'))
  process.env.TOOLBOX_NAS_HOME = home
})

after(async () => {
  delete process.env.TOOLBOX_NAS_HOME
  await rm(home, { recursive: true, force: true })
})

function fakeFetch(payload: unknown) {
  return async () => new Response(JSON.stringify(payload), { status: 200 })
}

async function buildTestApp() {
  const services = createServices({
    fetchImpl: fakeFetch([{ id: 'bitcoin', symbol: 'btc', name: 'Bitcoin', current_price: 60000 }])
  })
  await services.init()
  const app = buildApp(services, { token: 'test-token' })
  return { services, app }
}

describe('web api', () => {
  it('rejects unauthenticated, foreign origin, and rebound-host requests', async () => {
    const { app } = await buildTestApp()
    const noToken = await app.inject({ method: 'GET', url: '/api/overview' })
    assert.equal(noToken.statusCode, 401)
    const foreign = await app.inject({ method: 'GET', url: '/api/overview', headers: { authorization: 'Bearer test-token', origin: 'https://evil.example', host: 'localhost' } })
    assert.equal(foreign.statusCode, 403)
    const rebound = await app.inject({ method: 'GET', url: '/api/overview', headers: { authorization: 'Bearer test-token', host: 'evil.example' } })
    assert.equal(rebound.statusCode, 403)
    await app.close()
  })

  it('serves the dashboard page', async () => {
    const { app } = await buildTestApp()
    const res = await app.inject({ headers: { authorization: 'Bearer test-token' }, method: 'GET', url: '/' })
    assert.equal(res.statusCode, 200)
    assert.match(res.body, /toolbox-nas/)
    await app.close()
  })

  it('serves the dashboard with the shared widget-host pattern (rail on the right)', async () => {
    const { app } = await buildTestApp()
    const res = await app.inject({ headers: { authorization: 'Bearer test-token' }, method: 'GET', url: '/' })
    assert.equal(res.statusCode, 200)
    // Shared portable CSS from @toolbox/widgets is injected.
    assert.match(res.body, /--wh-rail-width/)
    assert.match(res.body, /\.mode-full > \.player-page/)
    // Glued stage + vertical rail, content first so the rail sits on the right.
    assert.match(res.body, /class="app-body mode-host/)
    assert.match(res.body, /class="host-screen"/)
    assert.match(res.body, /class="tool-rail"/)
    const contentAt = res.body.indexOf('<main class="content">')
    const railAt = res.body.indexOf('<nav class="tool-rail"')
    assert.ok(contentAt >= 0 && railAt > contentAt, 'rail must follow the glued content')
    // Existing widget cards are reused as-is and switchable from the rail.
    for (const id of ['card-crypto', 'card-gmail', 'card-resource', 'card-bundle']) {
      assert.ok(res.body.includes(`id="${id}"`), `missing ${id}`)
    }
    assert.match(res.body, /data-scr="overview"/)
    await app.close()
  })

  it('adopts the family foundation in the dashboard', async () => {
    const { app } = await buildTestApp()
    const res = await app.inject({ headers: { authorization: 'Bearer test-token' }, method: 'GET', url: '/' })
    assert.equal(res.statusCode, 200)
    // Family tokens, NAS blue identity, night/day themes and the shared focus ring.
    assert.match(res.body, /--family-font/)
    assert.match(res.body, /--family-radius-card/)
    assert.match(res.body, /--accent:\s*#73b5ee/i)
    assert.match(res.body, /:root\[data-theme="day"\]/)
    assert.match(res.body, /toolbox\.nas\.appearance\.theme/)
    assert.match(res.body, /outline:\s*2px solid var\(--accent\)/)
    await app.close()
  })

  it('returns an overview with all three widgets', async () => {
    const { app } = await buildTestApp()
    const res = await app.inject({ headers: { authorization: 'Bearer test-token' }, method: 'GET', url: '/api/overview' })
    assert.equal(res.statusCode, 200)
    const body = res.json()
    assert.ok('crypto' in body && 'gmail' in body && 'resource' in body)
    assert.equal(body.crypto.watchlist.length, 3)
    assert.ok(body.resource.cores > 0)
    await app.close()
  })

  it('refreshes crypto prices', async () => {
    const { app } = await buildTestApp()
    const res = await app.inject({ headers: { authorization: 'Bearer test-token' }, method: 'POST', url: '/api/crypto/refresh' })
    assert.equal(res.statusCode, 200)
    assert.equal(res.json().coins[0].price, 60000)
    await app.close()
  })

  it('updates the watchlist', async () => {
    const { app } = await buildTestApp()
    const res = await app.inject({ headers: { authorization: 'Bearer test-token' },
      method: 'POST',
      url: '/api/crypto/watchlist',
      payload: { watchlist: ['bitcoin'] }
    })
    assert.equal(res.statusCode, 200)
    assert.deepEqual(res.json().watchlist, ['bitcoin'])
    await app.close()
  })

  it('rejects an empty watchlist', async () => {
    const { app } = await buildTestApp()
    const res = await app.inject({ headers: { authorization: 'Bearer test-token' },
      method: 'POST',
      url: '/api/crypto/watchlist',
      payload: { watchlist: [] }
    })
    assert.equal(res.statusCode, 400)
    assert.equal(res.json().error.code, 'WATCHLIST_EMPTY')
    await app.close()
  })

  it('round-trips a widget bundle through export/import', async () => {
    const { app } = await buildTestApp()
    const exported = await app.inject({ headers: { authorization: 'Bearer test-token' }, method: 'GET', url: '/api/widgets/export' })
    assert.equal(exported.statusCode, 200)
    const bundle = exported.json()
    assert.equal(bundle.format, 'toolbox-widgets')

    const imported = await app.inject({ headers: { authorization: 'Bearer test-token' },
      method: 'POST',
      url: '/api/widgets/import',
      payload: bundle
    })
    assert.equal(imported.statusCode, 200)
    assert.deepEqual(imported.json().applied.sort(), ['crypto-watch', 'resource-monitor'])
    await app.close()
  })

  it('rejects a malformed bundle', async () => {
    const { app } = await buildTestApp()
    const res = await app.inject({ headers: { authorization: 'Bearer test-token' },
      method: 'POST',
      url: '/api/widgets/import',
      payload: { format: 'nope' }
    })
    assert.equal(res.statusCode, 400)
    assert.equal(res.json().error.code, 'BUNDLE_FORMAT')
    await app.close()
  })

  it('answers 404 with the shared error shape', async () => {
    const { app } = await buildTestApp()
    const res = await app.inject({ headers: { authorization: 'Bearer test-token' }, method: 'GET', url: '/api/crypto/series?id=nope&days=1' })
    assert.ok(res.statusCode === 400 || res.statusCode === 404)
    assert.match(res.json().error.code, /.+/)
    await app.close()
  })

  it('never leaks an upstream failure message to the client', async () => {
    const services = createServices({ fetchImpl: async () => { throw new Error('getaddrinfo ENOTFOUND api.coingecko.com') } })
    await services.init()
    const app = buildApp(services, { token: 'test-token' })
    const res = await app.inject({ headers: { authorization: 'Bearer test-token' }, method: 'POST', url: '/api/crypto/refresh' })
    assert.equal(res.statusCode, 200)
    // The widget core wraps transport failures in a friendly message; the raw
    // DNS error must not surface on the wire.
    assert.match(String(res.json().error), /Could not reach CoinGecko/)
    assert.doesNotMatch(JSON.stringify(res.json()), /ENOTFOUND|getaddrinfo/)
    await app.close()
  })

  it('rejects a non-object watchlist payload with 400', async () => {
    const { app } = await buildTestApp()
    const res = await app.inject({ headers: { authorization: 'Bearer test-token' }, method: 'POST', url: '/api/crypto/watchlist', payload: 'bitcoin' as unknown as object })
    assert.equal(res.statusCode, 400)
    await app.close()
  })

  it('serves /healthz without a token and reports the build', async () => {
    const { app } = await buildTestApp()
    const res = await app.inject({ method: 'GET', url: '/healthz' })
    assert.equal(res.statusCode, 200)
    const body = res.json()
    assert.equal(body.status, 'ok')
    assert.equal(body.app, 'toolbox-nas')
    assert.equal(typeof body.version, 'string')
    assert.deepEqual(body.widgets, ['crypto-watch', 'gmail-announcer', 'resource-monitor'])
    assert.ok(Number.isFinite(body.uptimeSec) && body.uptimeSec >= 0)
    await app.close()
  })

  it('keeps /api/* protected while / and /healthz are open', async () => {
    const { app } = await buildTestApp()
    assert.equal((await app.inject({ method: 'GET', url: '/api/system/stats' })).statusCode, 401)
    assert.equal((await app.inject({ method: 'GET', url: '/healthz' })).statusCode, 200)
    assert.equal((await app.inject({ method: 'GET', url: '/' })).statusCode, 200)
    await app.close()
  })
})
