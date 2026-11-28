#!/usr/bin/env node
/**
 * Show the toolbox-nas footprint in ToolboxContext: store readiness, plan rows,
 * tasks and recorded context items. Read only.
 *
 *   node scripts/nas-status.mjs
 */
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'

const entry = process.env.TOOLBOX_PERSISTENCE
  ?? resolve(process.cwd(), '..', 'toolbox-persistence', 'src', 'store.mjs')
const { createPersistence } = await import(pathToFileURL(entry).href)

const store = createPersistence({
  app: 'toolbox-nas',
  version: '0.2.0',
  scope: 'nas/local',
  // Read only: never replay the migration set here. The instance pays a large
  // first-touch cost per distinct statement after it has been idle, so the
  // documented maximum command timeout is used.
  migrate: false,
  sql: {
    server: process.env.TOOLBOX_NAS_SQL_SERVER ?? 'localhost',
    database: process.env.TOOLBOX_NAS_SQL_DATABASE ?? 'ToolboxContext',
    commandTimeoutSeconds: Number(process.env.TOOLBOX_NAS_SQL_TIMEOUT ?? 55)
  }
})

await store.init()
console.log('store:', JSON.stringify(store.status(), null, 2))

const plan = await store.getContext({ key: 'nas/assessment/2026-11-28' })
console.log('assessment item:', plan ? `found, ${String(plan.Content).length} chars, category ${plan.Category}` : 'missing')

const found = await store.searchContext({ query: 'toolbox-nas', limit: 10 })
console.log('nas context matches:', found.length)
for (const item of found) console.log(' -', item.ItemKey, '|', item.Category)

await store.close()
