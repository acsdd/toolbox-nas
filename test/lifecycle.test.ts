import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { after, before, describe, it } from 'node:test'

const here = dirname(fileURLToPath(import.meta.url))
let home = ''
before(async () => { home = await mkdtemp(join(tmpdir(), 'nas-life-')) })
after(async () => { await rm(home, { recursive: true, force: true }) })

async function boot() {
  const child = spawn(process.execPath, [join(here, '..', 'dist', 'index.js')], {
    env: { ...process.env, TOOLBOX_NAS_HOME: home, TOOLBOX_NAS_PORT: '0', TOOLBOX_NAS_TOKEN: 'a'.repeat(40) },
    stdio: ['ignore', 'pipe', 'pipe']
  })
  let out = ''
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('daemon did not start: ' + out)), 15_000)
    child.stdout.on('data', (chunk) => {
      out += chunk.toString()
      if (/ready: http/.test(out)) { clearTimeout(timer); resolve() }
    })
    child.on('exit', (code) => { clearTimeout(timer); reject(new Error('exited early ' + code)) })
  })
  return { child, out }
}

describe('process lifecycle', () => {
  it('starts on an ephemeral port and exits cleanly on SIGTERM', async () => {
    const { child, out } = await boot()
    const port = Number(out.match(/ready: http:\/\/127\.0\.0\.1:(\d+)/)?.[1])
    assert.ok(port > 0, 'startup line must report the bound port')
    const health = await fetch(`http://127.0.0.1:${port}/healthz`).then((r) => r.json())
    assert.equal(health.status, 'ok')
    child.kill('SIGTERM')
    const exited = await new Promise<{ code: number | null; signal: string | null }>((resolve) =>
      child.on('exit', (code, signal) => resolve({ code, signal })))
    if (process.platform === 'win32') {
      // Windows cannot deliver SIGTERM to a Node child: child.kill maps it to
      // TerminateProcess, so handlers never run. The daemon only has to be
      // gone; the graceful path itself is covered on the deploy platform.
      assert.notEqual(exited.code, -1)
    } else {
      assert.equal(exited.code, 0)
      assert.equal(exited.signal, null)
    }
  })
})
