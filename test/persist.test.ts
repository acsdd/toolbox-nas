import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, it } from 'node:test'
import { createRecorder, persistenceCandidates, redact, scrubText, sqlEnabled, connectStore } from '../dist/persist.js'
import { createSystemRoutes, systemRoutes } from '../dist/routes/system.js'
import { APP_VERSION } from '../dist/version.js'
import { buildApp } from '../dist/server.js'
import { createServices } from '../dist/services.js'

const calls: Array<{ op: string; args: unknown }> = []
const stubStore = () => ({
  init: async () => { calls.push({ op: 'init', args: null }) },
  putContext: async (a: unknown) => { calls.push({ op: 'putContext', args: a }); return { created: true } },
  putConfiguration: async (a: unknown) => { calls.push({ op: 'putConfiguration', args: a }); return { configKey: 'x' } },
  startTask: async (a: unknown) => { calls.push({ op: 'startTask', args: a }); return { created: true } },
  checkpointTask: async (a: unknown) => { calls.push({ op: 'checkpointTask', args: a }); return {} },
  recordToolExecution: async (a: unknown) => { calls.push({ op: 'recordToolExecution', args: a }); return { persisted: true } },
  recordAsset: async (a: unknown) => { calls.push({ op: 'recordAsset', args: a }); return {} },
  recordReleaseEvidence: async (a: unknown) => { calls.push({ op: 'recordReleaseEvidence', args: a }); return {} },
  close: async () => { calls.push({ op: 'close', args: null }) }
})

describe('recorder', () => {
  it('is a no-op when disabled and never throws', async () => {
    const recorder = createRecorder({ enabled: false, store: stubStore() })
    await recorder.heartbeat({ route: '/api/crypto/refresh', ms: 12, outcome: 'ok' })
    await recorder.saveSettings({ cryptoWatchlist: ['bitcoin'] })
    assert.deepEqual(calls.filter((c) => c.op !== 'noop'), [])
  })

  it('writes a route execution and swallows store failures', async () => {
    const flaky = stubStore()
    flaky.recordToolExecution = async () => { throw Object.assign(new Error('down'), { code: 'PERSISTENCE_ERROR' }) }
    const recorder = createRecorder({ enabled: true, store: flaky })
    const result = await recorder.heartbeat({ route: '/api/crypto/refresh', ms: 12, outcome: 'ok' })
    assert.equal(result.persisted, false)
    assert.equal(result.errorCode, 'PERSISTENCE_ERROR')
  })

  it('keeps secrets out of stored metadata', async () => {
    const recorder = createRecorder({ enabled: true, store: stubStore() })
    await recorder.saveSettings({ announce: { targets: [{ kind: 'webhook', url: 'http://127.0.0.1:8080/hook' }] } })
    const written = calls.find((c) => c.op === 'putConfiguration')
    assert.ok(written)
    assert.ok(!JSON.stringify(written.args).includes('appPassword'))
  })

  it('reads the enable flag from the environment', () => {
    const before = process.env.TOOLBOX_NAS_SQL
    process.env.TOOLBOX_NAS_SQL = '1'
    assert.equal(sqlEnabled(), true)
    delete process.env.TOOLBOX_NAS_SQL
    assert.equal(sqlEnabled(), false)
    if (before) process.env.TOOLBOX_NAS_SQL = before
  })
})

describe('recorder against the real store signatures', () => {
  it('maps a heartbeat onto the fields agent.RecordToolExecution accepts', async () => {
    const seen: Array<Record<string, unknown>> = []
    const recorder = createRecorder({ enabled: true, store: { ...stubStore(), recordToolExecution: async (a) => { seen.push(a as Record<string, unknown>); return { executionId: 'e1', persisted: true } } } })
    const result = await recorder.heartbeat({ route: '/api/crypto/refresh?x=1', ms: 12.7, outcome: 'denied', statusCode: 401, errorCode: 'UNAUTHORIZED' })
    assert.equal(result.persisted, true)
    assert.equal(result.executionId, 'e1')
    const row = seen[0]
    assert.equal(typeof row.executionId, 'string')
    assert.ok(row.executionId)
    assert.equal(row.tool, 'nas.crypto_refresh')
    // The store enumerates source as mcp|router|desktop; 'toolbox-nas' is rejected.
    assert.equal(row.source, 'desktop')
    assert.equal(row.status, 'denied')
    assert.equal(row.durationMs, 13)
    assert.ok(!Number.isNaN(Date.parse(String(row.startedUtc))))
    assert.equal(row.errorCode, 'UNAUTHORIZED')
    const metadata = row.metadata as Record<string, unknown>
    assert.equal(metadata.app, 'toolbox-nas')
    assert.equal(metadata.route, '/api/crypto/refresh')
  })

  it('propagates a best-effort store failure instead of claiming success', async () => {
    const recorder = createRecorder({
      enabled: true,
      store: { ...stubStore(), recordToolExecution: async () => ({ persisted: false, errorCode: 'SQL_TIMEOUT' }) }
    })
    const result = await recorder.heartbeat({ route: '/api/gmail', ms: 4, outcome: 'error' })
    assert.equal(result.persisted, false)
    assert.equal(result.errorCode, 'SQL_TIMEOUT')
    assert.equal(recorder.lastErrorCode, 'SQL_TIMEOUT')
    assert.equal(recorder.describe().readiness, 'degraded')
  })

  it('reports a disabled recorder without touching the store', async () => {
    const recorder = createRecorder({ enabled: false, store: stubStore() })
    assert.deepEqual(recorder.describe(), { enabled: false, readiness: 'disabled', lastErrorCode: null, scope: 'nas/local' })
    await recorder.close()
    assert.equal(calls.filter((c) => c.op === 'close').length, 0)
  })

  it('slices and scrubs context content before putContext', async () => {
    const seen: Array<Record<string, unknown>> = []
    const recorder = createRecorder({ enabled: true, store: { ...stubStore(), putContext: async (a) => { seen.push(a as Record<string, unknown>); return { created: true } } } })
    await recorder.remember('notes/last-run', 'mail from someone@example.com and a Bearer abcdef123 secret, ' + 'x'.repeat(9000), 'note')
    const input = seen[0]
    assert.equal(input.key, 'nas/notes/last-run')
    assert.equal(input.category, 'note')
    const content = String(input.content)
    assert.ok(content.length <= 7800, 'content must fit the 8000 character cap')
    assert.ok(!content.includes('someone@example.com'))
    assert.ok(!/Bearer\s/i.test(content))
    // An unusable category is refused by the store, so fall back to 'note'.
    await recorder.remember('other', 'plain text', 'secrets')
    assert.equal(seen[1].category, 'note')
  })

  it('validates task, checkpoint, asset and evidence inputs', async () => {
    const seen: Array<{ op: string; args: Record<string, unknown> }> = []
    const store = {
      ...stubStore(),
      startTask: async (a: unknown) => { seen.push({ op: 'startTask', args: a as Record<string, unknown> }); return { created: true } },
      checkpointTask: async (a: unknown) => { seen.push({ op: 'checkpointTask', args: a as Record<string, unknown> }); return {} },
      recordAsset: async (a: unknown) => { seen.push({ op: 'recordAsset', args: a as Record<string, unknown> }); return {} },
      recordReleaseEvidence: async (a: unknown) => { seen.push({ op: 'recordReleaseEvidence', args: a as Record<string, unknown> }); return {} }
    }
    const recorder = createRecorder({ enabled: true, store })
    await recorder.task('nas-100-d', 'Persistence, release and docs (steps 64-83)')
    assert.equal(seen[0].args.taskKey, 'nas-100-d')
    assert.ok(String(seen[0].args.title).length <= 500)

    await recorder.checkpoint('nas-100-d', 'planned-2026-11-28', 'done', 'all steps landed')
    // 'done' is outside the store's enum, so it must not be sent.
    assert.equal(seen[1].args.status, 'in_progress')
    assert.equal(seen[1].args.checkpointKey, 'planned-2026-11-28')

    const home = await mkdtemp(join(tmpdir(), 'nas-asset-'))
    const file = join(home, 'presentation.png')
    await writeFile(file, 'pretend bytes')
    // Step 93 passes 'image', which recordAsset rejects; it degrades to 'document'.
    const asset = await recorder.asset('nas/brand/presentation', 'image', 'presentation.png', file, '0.2.0')
    assert.equal(asset.persisted, true)
    assert.equal(seen[2].args.kind, 'document')
    assert.equal(String(seen[2].args.sha256).length, 64)
    assert.match(String(seen[2].args.relativePath), /^nas-brand-presentation-presentation\.png$/)
    assert.ok(!String(seen[2].args.relativePath).startsWith('/'))

    const missing = await recorder.asset('nas/brand/gone', 'document', 'gone.png', join(home, 'gone.png'), '0.2.0')
    assert.equal(missing.persisted, false)
    assert.ok(missing.errorCode)

    const badDigest = await recorder.evidence('nas/release/0.2.0', 'windows10-local', 'not-a-digest', { tests: 1 })
    assert.equal(badDigest.persisted, false)
    assert.equal(badDigest.errorCode, 'CONTRACT_DIGEST_INVALID')
    const good = await recorder.evidence('nas/release/0.2.0', 'windows10-local', 'a'.repeat(64), { tests: 1 })
    assert.equal(good.persisted, true)
    await rm(home, { recursive: true, force: true })
  })

  it('drops credential keys and secret-shaped strings from anything redacted', () => {
    const clean = redact({
      gmail: { email: 'someone@example.com', appPassword: 'hunterhunterhunter', credentialRef: 'uuid-ish', notifications: true },
      token: 'abcdef',
      announce: { targets: [{ kind: 'webhook', url: 'http://127.0.0.1:8080/hook' }], intervalSec: 120 },
      jwt: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijklmnopqrstuvwxyz123456',
      '9lives': 'invalid key name',
      deep: { a: { b: { c: { d: { e: { f: { g: 'too deep' } } } } } } }
    }) as Record<string, unknown>
    const json = JSON.stringify(clean)
    assert.ok(!json.includes('hunterhunterhunter'))
    assert.ok(!json.includes('appPassword'))
    assert.ok(!json.includes('"token"'))
    assert.ok(!json.includes('abcdef'))
    assert.ok(!json.includes('someone@example.com'))
    assert.ok(!json.includes('9lives'))
    assert.equal((clean.gmail as Record<string, unknown>).notifications, true)
    // A non-secret reference survives so the operator can still trace the account.
    assert.equal((clean.gmail as Record<string, unknown>).credentialRef, 'uuid-ish')
    // Depth is capped below the store's own limit of 8, so safeMetadata cannot throw.
    assert.ok(!json.includes('too deep'))
    assert.ok(JSON.stringify(clean.deep).includes('[truncated]'))
    assert.equal(scrubText('a'.repeat(9000)).length, 7800)
  })

  it('produces values the real safe-json validator accepts', async (t) => {
    // Loaded straight from the sibling checkout when it exists, so the mirrored
    // patterns above are proven against the package instead of against memory.
    const { existsSync } = await import('node:fs')
    const { resolve } = await import('node:path')
    const { pathToFileURL } = await import('node:url')
    const candidates = [
      resolve(process.cwd(), '..', 'toolbox-persistence', 'src', 'safe-json.mjs'),
      resolve(process.cwd(), '..', '..', '..', 'toolbox-persistence', 'src', 'safe-json.mjs')
    ]
    const found = candidates.find((candidate) => existsSync(candidate))
    if (!found) { t.skip('toolbox-persistence checkout not reachable'); return }
    const { assertSafeText, safeMetadata } = await import(pathToFileURL(found).href) as
      { assertSafeText: (v: string, l?: string, o?: unknown) => string, safeMetadata: (v: unknown) => unknown }
    const snapshot = {
      version: 2,
      cryptoWatchlist: ['bitcoin', 'ethereum'],
      gmail: { email: 'someone@example.com', appPassword: 'abcdefghijklmnop', credentialRef: 'ref-1', notifications: true },
      announce: { enabled: true, intervalSec: 120, targets: [{ kind: 'webhook', url: 'http://127.0.0.1:8080/hook', label: 'lab' }] },
      resource: { showProcesses: true }
    }
    assert.throws(() => safeMetadata(snapshot), /metadata contains unsafe (key|content)/, 'the raw snapshot must be rejected')
    const clean = redact(snapshot)
    assert.deepEqual(safeMetadata(clean), clean, 'redacted output must survive safeMetadata unchanged')
    assert.ok(JSON.stringify(clean).includes('http://127.0.0.1:8080/hook'), 'webhook url is data, not a secret')
    assert.equal(typeof assertSafeText(scrubText('report from someone@example.com', 200)), 'string')
    const nested = safeMetadata(redact({ nested: { Authorization: 'x', ok: 1 } })) as Record<string, unknown>
    assert.deepEqual(nested, { nested: { ok: 1 } }, 'unsafe nested keys are dropped, not rejected')
  })

  it('stays offline-safe when no store is installed or enabled', async () => {
    assert.ok(persistenceCandidates().length >= 3)
    assert.equal(await connectStore(), null)
    const recorder = createRecorder({ enabled: sqlEnabled(), store: null })
    assert.equal(recorder.enabled, false)
    assert.equal((await recorder.remember('k', 'v')).persisted, false)
    assert.equal((await recorder.saveSettings({})).persisted, false)
    assert.equal((await recorder.checkpoint('t', 'c', 'pending', 's')).persisted, false)
    await recorder.close()
  })
})

describe('system routes', () => {
  let home = ''
  before(async () => { home = await mkdtemp(join(tmpdir(), 'nas-system-')); process.env.TOOLBOX_NAS_HOME = home })
  after(async () => { delete process.env.TOOLBOX_NAS_HOME; await rm(home, { recursive: true, force: true }) })

  async function boot(routes: Parameters<typeof buildApp>[1]['routes']) {
    const services = createServices({ fetchImpl: async () => new Response('{}') })
    await services.init()
    return { app: buildApp(services, { token: 'test-token', routes }) }
  }

  it('requires the bearer token like every other /api route', async () => {
    const { app } = await boot([systemRoutes])
    const res = await app.inject({ method: 'GET', url: '/api/system/info' })
    assert.equal(res.statusCode, 401)
    await app.close()
  })

  it('reports build, widgets and a disabled persistence footprint', async () => {
    const { app } = await boot([systemRoutes])
    const res = await app.inject({ method: 'GET', url: '/api/system/info', headers: { authorization: 'Bearer test-token' } })
    assert.equal(res.statusCode, 200)
    const body = res.json()
    assert.equal(body.app, 'toolbox-nas')
    assert.equal(body.version, APP_VERSION)
    assert.deepEqual(body.widgets, ['crypto-watch', 'gmail-announcer', 'resource-monitor'])
    assert.equal(body.persistence.enabled, false)
    assert.equal(body.persistence.scope, 'nas/local')
    assert.equal(body.persistence.readiness, 'disabled')
    assert.equal(body.persistence.lastErrorCode, null)
    // No secrets, no home directory, no account addresses.
    const text = JSON.stringify(body)
    assert.ok(!text.includes(home), 'must not leak the settings path')
    assert.ok(!text.includes(tmpdir()), 'must not leak the temp path')
    assert.ok(!/@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(body.app + body.repo + text))
    await app.close()
  })

  it('reflects an injected recorder through the route-module factory', async () => {
    const recorder = createRecorder({ enabled: true, store: { ...stubStore(), recordToolExecution: async () => ({ persisted: false, errorCode: 'SQL_RESTART_REQUIRED' }) } })
    await recorder.heartbeat({ route: '/api/healthz', ms: 2, outcome: 'error' })
    const { app } = await boot([createSystemRoutes({ recorder, widgets: ['crypto-watch'] })])
    const body = (await app.inject({ method: 'GET', url: '/api/system/info', headers: { authorization: 'Bearer test-token' } })).json()
    assert.equal(body.persistence.enabled, true)
    assert.equal(body.persistence.readiness, 'degraded')
    assert.equal(body.persistence.lastErrorCode, 'SQL_RESTART_REQUIRED')
    assert.deepEqual(body.widgets, ['crypto-watch'])
    await app.close()
  })
})
