import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, it } from 'node:test'
import { configPath, loadSettings, saveSettings, DEFAULT_SETTINGS } from '../dist/config.js'

const memoryStore = () => {
  const map = new Map<string, string>()
  return { set: async (k: string, v: string) => { map.set(k, v) }, get: async (k: string) => map.get(k) ?? null, delete: async (k: string) => { map.delete(k) } }
}

let home = ''
before(async () => { home = await mkdtemp(join(tmpdir(), 'nas-cfg-')); process.env.TOOLBOX_NAS_HOME = home })
after(async () => { delete process.env.TOOLBOX_NAS_HOME; await rm(home, { recursive: true, force: true }) })

describe('settings v2', () => {
  it('defaults announce to disabled with no targets', async () => {
    const settings = await loadSettings(memoryStore())
    assert.deepEqual(settings.announce, { enabled: false, intervalSec: 120, targets: [] })
  })
  it('upgrades a v1 file without losing the watchlist', async () => {
    await writeFile(configPath(), JSON.stringify({ version: 1, cryptoWatchlist: ['dogecoin'], gmail: null, resource: { showProcesses: false } }), 'utf8')
    const settings = await loadSettings(memoryStore())
    assert.deepEqual(settings.cryptoWatchlist, ['dogecoin'])
    assert.equal(settings.resource.showProcesses, false)
    assert.equal(settings.announce.intervalSec, 120)
  })
  it('drops a webhook target whose url is not http(s)', async () => {
    const store = memoryStore()
    await saveSettings({ ...DEFAULT_SETTINGS, announce: { enabled: true, intervalSec: 5, targets: [{ kind: 'webhook', url: 'ftp://nope' }, { kind: 'webhook', url: 'http://127.0.0.1:8080/hook' }] } })
    const stored = JSON.parse(await readFile(configPath(), 'utf8'))
    assert.equal(stored.version, 2)
    const settings = await loadSettings(store)
    assert.equal(settings.announce.targets.length, 1)
    assert.equal(settings.announce.targets[0].url, 'http://127.0.0.1:8080/hook')
  })
  it('clamps the interval to the supported range', async () => {
    await saveSettings({ ...DEFAULT_SETTINGS, announce: { enabled: true, intervalSec: 1, targets: [] } })
    const settings = await loadSettings(memoryStore())
    assert.ok(settings.announce.intervalSec >= 30 && settings.announce.intervalSec <= 3600)
  })
  it('never keeps more than eight targets', async () => {
    const targets = Array.from({ length: 12 }, (_unused, index) => ({ kind: 'webhook' as const, url: `http://127.0.0.1:8080/hook/${index}` }))
    await saveSettings({ ...DEFAULT_SETTINGS, announce: { enabled: true, intervalSec: 120, targets } })
    const settings = await loadSettings(memoryStore())
    assert.equal(settings.announce.targets.length, 8)
  })
  it('keeps the gmail credential reference out of the file during a v1 upgrade', async () => {
    const store = memoryStore()
    await writeFile(configPath(), JSON.stringify({ version: 1, cryptoWatchlist: [], gmail: { email: 'a@example.com', password: 'hunterhunterhunter12' }, resource: {} }), 'utf8')
    const settings = await loadSettings(store)
    assert.equal(settings.gmail?.email, 'a@example.com')
    assert.ok(settings.gmail?.credentialRef)
    assert.ok(await store.get(settings.gmail?.credentialRef ?? ''))
    const rewritten = JSON.parse(await readFile(configPath(), 'utf8'))
    assert.equal(rewritten.gmail.password, undefined)
  })
})
