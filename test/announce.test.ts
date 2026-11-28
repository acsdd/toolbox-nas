import assert from 'node:assert/strict'
import Fastify from 'fastify'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, it } from 'node:test'
import { createServices } from '../dist/services.js'
import { announceRoutes } from '../dist/routes/announce.js'
import { buildApp } from '../dist/server.js'

const homes: string[] = []
after(async () => {
  delete process.env.TOOLBOX_NAS_HOME
  for (const dir of homes) await rm(dir, { recursive: true, force: true })
})

/** Each boot gets its own settings home so the tests stay order independent. */
async function boot() {
  const home = await mkdtemp(join(tmpdir(), 'nas-ann-'))
  homes.push(home)
  process.env.TOOLBOX_NAS_HOME = home
  const services = createServices({ fetchImpl: async () => new Response('{"ok":true}') })
  await services.init()
  const app = Fastify()
  await announceRoutes(app, services)
  return { app, services, home }
}

describe('announce api', () => {
  it('starts disabled and reports settings plus scheduler state', async () => {
    const { app, services } = await boot()
    const res = await app.inject({ method: 'GET', url: '/api/announce' })
    assert.equal(res.statusCode, 200)
    assert.equal(res.json().settings.enabled, false)
    assert.equal(res.json().scheduler.running, false)
    assert.deepEqual(res.json().settings.targets, [])
    assert.deepEqual(res.json().recent, [])
    await app.close()
    await services.close()
  })

  it('adds and removes a webhook target', async () => {
    const { app, services } = await boot()
    const added = await app.inject({ method: 'POST', url: '/api/announce/targets', payload: { url: 'http://127.0.0.1:8080/hook', label: 'lab' } })
    assert.equal(added.statusCode, 200)
    assert.equal(added.json().settings.targets.length, 1)
    assert.equal(added.json().settings.targets[0].label, 'lab')
    const removed = await app.inject({ method: 'DELETE', url: '/api/announce/targets/0' })
    assert.equal(removed.statusCode, 200)
    assert.equal(removed.json().settings.targets.length, 0)
    await app.close()
    await services.close()
  })

  it('refuses a non-http target url', async () => {
    const { app, services } = await boot()
    const res = await app.inject({ method: 'POST', url: '/api/announce/targets', payload: { url: 'ftp://127.0.0.1' } })
    assert.notEqual(res.statusCode, 200)
    const after = await app.inject({ method: 'GET', url: '/api/announce' })
    assert.deepEqual(after.json().settings.targets, [])
    await app.close()
    await services.close()
  })

  it('persists targets and settings across a restart', async () => {
    const first = await boot()
    await first.app.inject({ method: 'POST', url: '/api/announce/targets', payload: { url: 'http://127.0.0.1:8080/hook' } })
    await first.app.inject({ method: 'POST', url: '/api/announce/enable', payload: { enabled: true, intervalSec: 45 } })
    await first.app.close()
    await first.services.close()

    process.env.TOOLBOX_NAS_HOME = first.home
    const services = createServices({ fetchImpl: async () => new Response('{"ok":true}') })
    await services.init()
    const status = services.announceStatus()
    assert.equal(status.settings.targets.length, 1)
    assert.equal(status.settings.intervalSec, 45)
    assert.equal(status.settings.enabled, true)
    // init() starts the scheduler when announce is enabled, without blocking.
    assert.equal(status.scheduler.running, true)
    await services.close()
    assert.equal(services.announceStatus().scheduler.running, false)
  })

  it('clamps the interval and caps the target list', async () => {
    const { app, services } = await boot()
    const enabled = await app.inject({ method: 'POST', url: '/api/announce/enable', payload: { enabled: true, intervalSec: 1 } })
    assert.equal(enabled.statusCode, 200)
    assert.equal(enabled.json().settings.intervalSec, 30)
    assert.equal(enabled.json().scheduler.intervalMs, 30_000)
    for (let index = 0; index < 10; index += 1) {
      await app.inject({ method: 'POST', url: '/api/announce/targets', payload: { url: `http://127.0.0.1:8080/hook/${index}` } })
    }
    const status = await app.inject({ method: 'GET', url: '/api/announce' })
    assert.equal(status.json().settings.targets.length, 8)
    await app.close()
    await services.close()
  })

  it('refuses to enable without a usable interval or a malformed body', async () => {
    const { app, services } = await boot()
    const bad = await app.inject({ method: 'POST', url: '/api/announce/enable', payload: { intervalSec: 'abc' } })
    assert.notEqual(bad.statusCode, 200)
    const missing = await app.inject({ method: 'POST', url: '/api/announce/targets', payload: {} })
    assert.notEqual(missing.statusCode, 200)
    const badIndex = await app.inject({ method: 'DELETE', url: '/api/announce/targets/7' })
    assert.notEqual(badIndex.statusCode, 200)
    await app.close()
    await services.close()
  })

  it('run now returns the status and never leaks a credential', async () => {
    const { app, services } = await boot()
    await app.inject({ method: 'POST', url: '/api/announce/targets', payload: { url: 'http://127.0.0.1:8080/hook' } })
    const res = await app.inject({ method: 'POST', url: '/api/announce/run' })
    assert.equal(res.statusCode, 200)
    assert.equal(res.json().scheduler.runs >= 1, true)
    assert.ok(!res.body.includes('password'))
    assert.ok(!res.body.includes('credentialRef'))
    await app.close()
    await services.close()
  })

  it('registers as a RouteModule through buildApp behind the token gate', async () => {
    const { services } = await boot()
    const app = buildApp(services, { token: 'test-token', routes: [announceRoutes] })
    const denied = await app.inject({ method: 'GET', url: '/api/announce' })
    assert.equal(denied.statusCode, 401)
    const added = await app.inject({
      method: 'POST', url: '/api/announce/targets',
      headers: { authorization: 'Bearer test-token' },
      payload: { url: 'http://127.0.0.1:8080/hook' }
    })
    assert.equal(added.statusCode, 200)
    const allowed = await app.inject({ method: 'GET', url: '/api/announce', headers: { authorization: 'Bearer test-token' } })
    assert.equal(allowed.statusCode, 200)
    assert.equal(allowed.json().settings.targets.length, 1)
    await app.close()
    await services.close()
  })
})
