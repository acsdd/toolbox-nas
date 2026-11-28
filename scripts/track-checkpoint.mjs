#!/usr/bin/env node
/**
 * Checkpoint one NAS track in ToolboxContext: agent.CheckpointTask on the
 * 'nas-100-<id>' task created by scripts/register-nas.mjs.
 *
 *   node scripts/track-checkpoint.mjs d completed "persist module, system routes, docs, CI"
 *   node scripts/track-checkpoint.mjs e in_progress "integration verified" --step 90
 *   node scripts/track-checkpoint.mjs a completed "dry run" --dry-run
 *
 * MIGRATION RULE: `migrate: false` — only scripts/register-nas.mjs applies
 * migrations. The command timeout stays inside the 2-60 range the package
 * accepts, and a fresh store instance is built for every attempt because a
 * timed-out statement poisons the PowerShell host (SQL_RESTART_REQUIRED).
 */
import { existsSync, readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'

const STATUSES = ['pending', 'in_progress', 'blocked', 'completed', 'failed', 'cancelled']
const args = process.argv.slice(2)
const dryRun = args.includes('--dry-run')
const option = (name, fallback) => {
  const index = args.indexOf('--' + name)
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback
}
const positional = args.filter((entry, index) => !entry.startsWith('--') && !args[index - 1]?.startsWith('--'))
const [trackId, status, summary = ''] = positional

if (!trackId || !status) {
  console.error('usage: node scripts/track-checkpoint.mjs <a|b|c|d|e> <' + STATUSES.join('|') + '> "<summary>" [--step N] [--dry-run]')
  process.exit(2)
}
if (!/^[a-e]$/.test(trackId)) { console.error(`unknown track '${trackId}', expected a|b|c|d|e`); process.exit(2) }
if (!STATUSES.includes(status)) { console.error(`unknown status '${status}', expected ${STATUSES.join('|')}`); process.exit(2) }
if (!summary.trim()) { console.error('a checkpoint summary is required (it is stored as free text, keep it secret-free)'); process.exit(2) }

const index = JSON.parse(readFileSync(new URL('./nas-plan-index.json', import.meta.url), 'utf8'))
const track = index.tracks.find((entry) => entry.id === trackId)
if (!track) { console.error(`track '${trackId}' is not in scripts/nas-plan-index.json`); process.exit(1) }

const day = new Date().toISOString().slice(0, 10)
const step = option('step', String(track.lastStep))
const taskKey = 'nas-100-' + trackId
const checkpointKey = `${day}-${step}`
const timeout = Math.min(60, Math.max(2, Math.round(Number(process.env.TOOLBOX_NAS_SQL_TIMEOUT ?? 55)) || 55))

if (dryRun) {
  console.log(JSON.stringify({ taskKey, checkpointKey, status, summary, timeoutSeconds: timeout }, null, 2))
  console.log('dry run: nothing written')
  process.exit(0)
}

const primary = process.env.TOOLBOX_PERSISTENCE ?? resolve(process.cwd(), '..', 'toolbox-persistence', 'src', 'store.mjs')
const entry = existsSync(primary) ? primary : resolve(process.cwd(), '..', '..', '..', 'toolbox-persistence', 'src', 'store.mjs')
if (!existsSync(entry)) {
  console.error(`toolbox-persistence not reachable at ${primary}; set TOOLBOX_PERSISTENCE to its src/store.mjs`)
  process.exit(1)
}
const { createPersistence } = await import(pathToFileURL(entry).href)

function makeStore() {
  return createPersistence({
    app: 'toolbox-nas',
    version: index.version ?? '0.2.0',
    scope: 'nas/local',
    migrate: false,
    sql: {
      server: process.env.TOOLBOX_NAS_SQL_SERVER ?? 'localhost',
      database: process.env.TOOLBOX_NAS_SQL_DATABASE ?? 'ToolboxContext',
      commandTimeoutSeconds: timeout
    }
  })
}

let store = makeStore()
for (let attempt = 1; ; attempt++) {
  try {
    await store.init()
    await store.checkpointTask({
      taskKey,
      checkpointKey,
      status,
      summary: summary.slice(0, 2_000).replace(/\s+/g, ' '),
      metadata: { track: trackId, firstStep: track.firstStep, lastStep: track.lastStep }
    })
    console.log(`checkpointed ${taskKey} at ${checkpointKey} as ${status}`)
    await store.close()
    break
  } catch (error) {
    await store.close().catch(() => {})
    // The host is poisoned after a timeout, so only a brand new instance can work.
    if (attempt >= 2) {
      console.error(`FAILED after ${attempt} attempts: ${error instanceof Error ? error.message : String(error)} (code: ${error?.code ?? 'PERSISTENCE_ERROR'})`)
      console.error('a fresh process is required after a SQL timeout (SQL_RESTART_REQUIRED)')
      process.exit(1)
    }
    store = makeStore()
    await new Promise((done) => setTimeout(done, 2000))
  }
}
