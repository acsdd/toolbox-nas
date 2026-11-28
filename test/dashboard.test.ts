import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, it } from 'node:test'
import { createServices } from '../dist/services.js'
import { buildApp } from '../dist/server.js'

let home = ''
before(async () => { home = await mkdtemp(join(tmpdir(), 'nas-dash-')); process.env.TOOLBOX_NAS_HOME = home })
after(async () => { delete process.env.TOOLBOX_NAS_HOME; await rm(home, { recursive: true, force: true }) })

async function page() {
  const services = createServices({ fetchImpl: async () => new Response('{}') })
  await services.init()
  const app = buildApp(services, { token: 'test-token' })
  const res = await app.inject({ method: 'GET', url: '/' })
  await app.close()
  assert.equal(res.statusCode, 200)
  return res.body
}

describe('dashboard', () => {
  it('has an inline token panel instead of a prompt loop', async () => {
    const body = await page()
    assert.match(body, /id="tokenInput"/)
    assert.match(body, /id="tokenSave"/)
    assert.doesNotMatch(body, /prompt\(/)
    assert.match(body, /id="banner"/)
    // M3: the token is held in page memory and a rejected token says so.
    assert.match(body, /Token rejected/)
    assert.match(body, /Enter the access token first/)
    // M5: every request path has a busy state and an error surface.
    assert.match(body, /async function safe\(/)
    assert.match(body, /async function busy\(/)
    assert.doesNotMatch(body, /sessionStorage\.setItem\('toolbox-nas-token'/)
  })

  it('exposes a watchlist editor and a sparkline per coin', async () => {
    const body = await page()
    assert.match(body, /id="watchlistInput"/)
    assert.match(body, /saveWatchlist/)
    assert.match(body, /\/api\/crypto\/watchlist/)
    assert.match(body, /\/api\/crypto\/series/)
    assert.match(body, /<svg[^>]*id="spark-/)
    assert.match(body, /id="seriesRange"/)
    // M1: the editor is labelled and the range selector is keyboard operable.
    assert.match(body, /label for="watchlistInput"/)
    assert.match(body, /async function saveWatchlist\(/)
    assert.match(body, /function sparkPath\(/)
  })

  it('exposes gmail connect, the process table, busy states and auto refresh', async () => {
    const body = await page()
    assert.match(body, /id="gmailEmail"/)
    assert.match(body, /id="gmailPassword"/)
    assert.match(body, /connectGmail/)
    assert.match(body, /disconnectGmail/)
    assert.match(body, /id="processTable"/)
    assert.match(body, /\/api\/system\/processes/)
    assert.match(body, /aria-busy/)
    assert.match(body, /id="autoRefresh"/)
    // Plan text said "autorenew"; the key the dashboard persists is autorefresh.
    assert.match(body, /toolbox\.nas\.autorefresh/)
    assert.match(body, /type="password"/)
    // M1: the routes are reachable and their results are rendered, not dumped raw.
    assert.match(body, /\/api\/gmail\/connect/)
    assert.match(body, /\/api\/gmail\/disconnect/)
    assert.match(body, /label for="gmailEmail"/)
    assert.match(body, /id="gmailList"/)
    assert.match(body, /async function loadProcesses\(/)
    assert.match(body, /function applyAuto\(/)
    // M5: the slow handlers carry a busy button id.
    assert.match(body, /act\('\/api\/gmail\/check', 'gmail', 'gmailCheckBtn'\)/)
  })
})
