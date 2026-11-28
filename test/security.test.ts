import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, it } from 'node:test'
import { createServices } from '../dist/services.js'
import { buildApp } from '../dist/server.js'

let home = ''
before(async () => { home = await mkdtemp(join(tmpdir(), 'nas-sec-')); process.env.TOOLBOX_NAS_HOME = home })
after(async () => { delete process.env.TOOLBOX_NAS_HOME; await rm(home, { recursive: true, force: true }) })

function app(maxFailures = 3) {
  const services = createServices({ fetchImpl: async () => new Response('{}') })
  return buildApp(services, { token: 'test-token', maxAuthFailures: maxFailures })
}

describe('token throttle', () => {
  it('locks out a source after the configured failures and recovers on success', async () => {
    const app_ = app()
    for (let i = 0; i < 3; i++) {
      const r = await app_.inject({ url: '/api/overview', headers: { authorization: 'Bearer wrong', 'x-forwarded-for': '203.0.113.7' } })
      assert.equal(r.statusCode, 401)
    }
    const blocked = await app_.inject({ url: '/api/overview', headers: { authorization: 'Bearer wrong', 'x-forwarded-for': '203.0.113.7' } })
    assert.equal(blocked.statusCode, 429)
    const other = await app_.inject({ url: '/api/overview', headers: { authorization: 'Bearer wrong', 'x-forwarded-for': '203.0.113.8' } })
    assert.equal(other.statusCode, 401)
    await app_.close()
  })

  it('clears the bucket after an authenticated success', async () => {
    const services = createServices({
      fetchImpl: async () => new Response(JSON.stringify([{ id: 'bitcoin', symbol: 'btc', name: 'Bitcoin', current_price: 1 }]))
    })
    await services.init()
    const app_ = buildApp(services, { token: 'test-token', maxAuthFailures: 3 })
    for (let i = 0; i < 2; i++) {
      const r = await app_.inject({ url: '/api/overview', headers: { authorization: 'Bearer wrong', 'x-forwarded-for': '203.0.113.9' } })
      assert.equal(r.statusCode, 401)
    }
    const ok = await app_.inject({ url: '/api/overview', headers: { authorization: 'Bearer test-token', 'x-forwarded-for': '203.0.113.9' } })
    assert.equal(ok.statusCode, 200)
    for (let i = 0; i < 2; i++) {
      const r = await app_.inject({ url: '/api/overview', headers: { authorization: 'Bearer wrong', 'x-forwarded-for': '203.0.113.9' } })
      assert.equal(r.statusCode, 401)
    }
    await app_.close()
  })

  it('stays disabled for loopback defaults', async () => {
    const app_ = buildApp(createServices({ fetchImpl: async () => new Response('{}') }), { token: 'test-token' })
    for (let i = 0; i < 5; i++) {
      const r = await app_.inject({ url: '/api/overview', headers: { authorization: 'Bearer wrong' } })
      assert.equal(r.statusCode, 401)
    }
    await app_.close()
  })
})
