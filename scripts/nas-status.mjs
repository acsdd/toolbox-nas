#!/usr/bin/env node
/**
 * Show the toolbox-nas footprint in ToolboxContext: store readiness, plan rows,
 * tasks and recorded context items. Read only.
 *
 *   node scripts/nas-status.mjs
 *
 * MIGRATION RULE: `migrate: false` is mandatory here. Only scripts/register-nas.mjs
 * applies migrations; a read-only probe must never replay them (the first
 * agent.ApplyMigration statement measured 46 s on the reference host). The command
 * timeout stays inside the 2-60 range the package accepts.
 */
import { existsSync, readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'

const entry = process.env.TOOLBOX_PERSISTENCE
  ?? resolve(process.cwd(), '..', 'toolbox-persistence', 'src', 'store.mjs')
const fallbackEntry = resolve(process.cwd(), '..', '..', '..', 'toolbox-persistence', 'src', 'store.mjs')
const target = existsSync(entry) ? entry : fallbackEntry
if (!existsSync(target)) {
  console.error(`toolbox-persistence not reachable at ${entry}; set TOOLBOX_PERSISTENCE to its src/store.mjs`)
  process.exit(1)
}
const { createPersistence } = await import(pathToFileURL(target).href)

const index = JSON.parse(readFileSync(new URL('./nas-plan-index.json', import.meta.url), 'utf8'))
const store = createPersistence({
  app: 'toolbox-nas',
  version: index.version ?? '0.2.0',
  scope: 'nas/local',
  // Read only: never replay the migration set here. The instance pays a large
  // first-touch cost per distinct statement after it has been idle, so the
  // documented maximum command timeout is used.
  migrate: false,
  sql: {
    server: process.env.TOOLBOX_NAS_SQL_SERVER ?? 'localhost',
    database: process.env.TOOLBOX_NAS_SQL_DATABASE ?? 'ToolboxContext',
    commandTimeoutSeconds: Math.min(60, Math.max(2, Math.round(Number(process.env.TOOLBOX_NAS_SQL_TIMEOUT ?? 55)) || 55))
  }
})

try {
  await store.init()
} catch (error) {
  // A timed-out statement leaves the PowerShell host unusable: the fix is a new
  // process, not a retry on this instance.
  console.error(`store unreachable: ${error instanceof Error ? error.message : String(error)} (code: ${error?.code ?? 'SQL_UNREACHABLE'})`)
  console.error('a fresh process is required after a SQL timeout (SQL_RESTART_REQUIRED)')
  await store.close().catch(() => {})
  process.exit(1)
}

console.log('store:', JSON.stringify(store.status(), null, 2))

const plan = await store.getContext({ key: 'nas/assessment/2026-11-28' })
console.log('assessment item:', plan ? `found, ${String(plan.Content).length} chars, category ${plan.Category}` : 'missing')

const found = await store.searchContext({ query: 'toolbox-nas', limit: 10 })
console.log('nas context matches:', found.length)
for (const item of found) console.log(' -', item.ItemKey, '|', item.Category)

await store.close()
