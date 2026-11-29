import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, it } from 'node:test'
import { configPath } from '../dist/config.js'
import { createServices, settingsSnapshot } from '../dist/services.js'

const memoryStore = () => {
  const map = new Map<string, string>()
  return {
    set: async (key: string, value: string) => { map.set(key, value) },
    get: async (key: string) => map.get(key) ?? null,
    delete: async (key: string) => { map.delete(key) }
  }
}

let home = ''
before(async () => {
  home = await mkdtemp(join(tmpdir(), 'nas-snapshot-'))
  process.env.TOOLBOX_NAS_HOME = home
  await writeFile(configPath(), JSON.stringify({
    version: 2,
    cryptoWatchlist: ['dogecoin'],
    gmail: null,
    resource: { diskPath: 'D:\\', showProcesses: false },
    announce: { enabled: false, intervalSec: 300, targets: [] }
  }))
})
after(async () => {
  delete process.env.TOOLBOX_NAS_HOME
  await rm(home, { recursive: true, force: true })
})

describe('persistence settings snapshot', () => {
  it('includes the asynchronously exported widget bundle and current settings', async () => {
    const services = createServices({ credentialStore: memoryStore() })
    await services.init()
    try {
      const snapshot = await settingsSnapshot(services)
      assert.deepEqual(snapshot.watchlist, ['dogecoin'])
      assert.equal(snapshot.gmailConfigured, false)
      assert.deepEqual(snapshot.announce, { enabled: false, intervalSec: 300, targets: [] })

      const bundle = snapshot.bundle as {
        format: string
        formatVersion: number
        widgets: Array<{ widget: string; settings: Record<string, unknown> }>
      }
      assert.equal(bundle.format, 'toolbox-widgets')
      assert.equal(bundle.formatVersion, 1)
      assert.deepEqual(bundle.widgets.map((entry) => entry.widget), ['crypto-watch', 'resource-monitor'])
      assert.deepEqual(bundle.widgets[0]?.settings.watchlist, ['dogecoin'])
      assert.deepEqual(bundle.widgets[1]?.settings, { diskPath: 'D:\\', showProcesses: false })
    } finally {
      await services.close()
    }
  })
})
