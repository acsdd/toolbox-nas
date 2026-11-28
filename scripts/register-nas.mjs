#!/usr/bin/env node
/**
 * Register toolbox-nas and its 100-step plan in the ToolboxContext store.
 *
 * Idempotent: configurations upsert by key, tasks upsert by task key, context
 * items upsert by key. Safe to re-run after the plan file changes.
 *
 *   node scripts/register-nas.mjs [--server localhost] [--database ToolboxContext] [--dry-run]
 *
 * The persistence package lives in the sibling toolbox-persistence checkout by
 * default; override with TOOLBOX_PERSISTENCE when working from a worktree.
 *
 * MIGRATION RULE: this is the ONE script allowed to run migrations. It creates
 * the store without `migrate: false` on purpose, because the schema has to exist
 * before anything else can be written. Every other entry point — src/persist.ts
 * (connectStore), scripts/nas-status.mjs, scripts/track-checkpoint.mjs — must
 * pass `migrate: false`, because on the reference host the first migration
 * statement measured 46 s and a request path may never block that long. Keep
 * `--timeout` / commandTimeoutSeconds inside the 2-60 range the package accepts.
 * A statement that times out poisons the PowerShell host (SQL_RESTART_REQUIRED),
 * so a retry always builds a fresh createPersistence instance.
 */
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'

const args = process.argv.slice(2)
function flag(name, fallback) {
  const index = args.indexOf('--' + name)
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback
}
const dryRun = args.includes('--dry-run')
const server = flag('server', process.env.TOOLBOX_NAS_SQL_SERVER ?? 'localhost')
const database = flag('database', process.env.TOOLBOX_NAS_SQL_DATABASE ?? 'ToolboxContext')
// The first write after the instance has been idle pays a cold page-read cost
// that regularly exceeds the 20s default, so allow the documented maximum.
// The package rejects anything outside 2-60, so clamp rather than pass it through.
const commandTimeoutSeconds = Math.min(60, Math.max(2, Math.round(Number(flag('timeout', process.env.TOOLBOX_NAS_SQL_TIMEOUT ?? 55))) || 55))

const persistenceEntry = process.env.TOOLBOX_PERSISTENCE
  ?? resolve(process.cwd(), '..', 'toolbox-persistence', 'src', 'store.mjs')
const { createPersistence } = await import(pathToFileURL(persistenceEntry).href)

const repoRoot = resolve(import.meta.dirname, '..')
const read = (relative) => readFileSync(resolve(repoRoot, relative), 'utf8')

const planPath = 'docs/superpowers/plans/2026-11-28-toolbox-nas-next-100-steps.md'
const assessmentPath = 'docs/ASSESSMENT-2026-11-28.md'
const planIndex = JSON.parse(read('scripts/nas-plan-index.json'))

/**
 * The store rejects credential-shaped text, so prose that merely names the auth
 * scheme is reworded and anything that looks like a real secret is redacted.
 */
function scrub(text) {
  return text
    .replace(/\bbearer\s+token\b/gi, 'access token')
    .replace(/\bbearer\s+[A-Za-z0-9._~+/=-]{4,}/g, 'access token')
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, 'a redacted address')
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, 'a redacted token')
    .replace(/([a-z][a-z0-9+.-]*:\/\/)[^\s/@:]+:[^\s/@]+@/gi, '$1redacted@')
}

/** Findings from the assessment; kept short so the 8000 character cap holds. */
function assessmentSummary(markdown) {
  const lines = markdown.split('\n')
  const keep = []
  let grabbing = false
  for (const line of lines) {
    if (/^## 3\. Findings/.test(line)) grabbing = true
    if (/^## 4\./.test(line)) grabbing = false
    if (grabbing && /^(\*\*H|### |\*\*M|\*\*L)/.test(line)) keep.push(line.replace(/\*\*/g, '').trim())
  }
  const header = lines.slice(0, 6).filter((line) => line.startsWith('**')).join('\n')
  const body = keep.join('\n') || lines.slice(0, 40).join('\n')
  const summary = `${header}\n\n${body}\n\nFull assessment: ${assessmentPath}`
  const cleaned = scrub(summary)
  return cleaned.length > 7800 ? cleaned.slice(0, 7800) : cleaned
}

function makeStore() {
  return createPersistence({
    app: 'toolbox-nas',
    version: planIndex.version ?? '0.2.0',
    scope: 'nas/local',
    sql: { server, database, commandTimeoutSeconds }
  })
}

let store = makeStore()

const report = []
function describe(error) {
  const cause = error instanceof Error && error.cause ? ` cause=${error.cause instanceof Error ? error.cause.message : String(error.cause)}` : ''
  const code = error && typeof error === 'object' && 'code' in error ? ` (${error.code})` : ''
  return `${error instanceof Error ? error.message : String(error)}${code}${cause}`
}
async function step(label, run) {
  try {
    const value = await run()
    report.push(`${label}: ok${value && value.created === false ? ' (unchanged)' : ''}`)
  } catch (error) {
    report.push(`${label}: FAILED ${describe(error)}`)
  }
}

if (dryRun) {
  console.log(JSON.stringify({ server, database, plan: planIndex.tracks.map((t) => 'nas-100-' + t.id) }, null, 2))
  console.log('dry run: nothing written')
  process.exit(0)
}

// A timed-out command poisons the PowerShell host, so each attempt uses a fresh store.
for (let attempt = 1; ; attempt++) {
  try {
    await store.init()
    report.push(`init: ok on attempt ${attempt}`)
    break
  } catch (error) {
    report.push(`init attempt ${attempt}: FAILED ${describe(error)}`)
    await store.close().catch(() => {})
    if (attempt >= 3) {
      console.log(report.join('\n'))
      throw error
    }
    store = makeStore()
    await new Promise((done) => setTimeout(done, 3000))
  }
}

await step('app manifest', () => store.putConfiguration({
  configKey: 'nas/app-manifest',
  category: 'runtime',
  schemaVersion: 1,
  value: {
    name: 'Toolbox NAS',
    repo: 'https://github.com/acsdd/toolbox-nas',
    site: 'https://acsdd.github.io/toolbox-nas/',
    status: 'internal_UAT',
    targetVersion: planIndex.version,
    port: 3852,
    entrypoint: 'dist/index.js',
    widgets: ['crypto-watch', 'gmail-announcer', 'resource-monitor'],
    env: ['TOOLBOX_NAS_HOST', 'TOOLBOX_NAS_PORT', 'TOOLBOX_NAS_TOKEN', 'TOOLBOX_NAS_HOME', 'TOOLBOX_NAS_TLS_CERT', 'TOOLBOX_NAS_TLS_KEY',
      'TOOLBOX_NAS_SQL', 'TOOLBOX_NAS_SQL_SERVER', 'TOOLBOX_NAS_SQL_DATABASE', 'TOOLBOX_NAS_SQL_TIMEOUT', 'TOOLBOX_NAS_VERSION', 'TOOLBOX_PERSISTENCE'],
    persistence: { scope: 'nas/local', optIn: 'TOOLBOX_NAS_SQL=1', migrations: 'register-nas.mjs only' }
  }
}))

await step('100 step plan', () => store.putConfiguration({
  configKey: 'nas/plan/next-100-steps',
  category: 'policy',
  schemaVersion: 1,
  value: planIndex
}))

await step('assessment context', () => store.putContext({
  key: 'nas/assessment/2026-11-28',
  category: 'decision',
  content: assessmentSummary(read(assessmentPath)),
  metadata: { source: assessmentPath, findings: ['H1', 'H2', 'H3', 'H4', 'M1', 'M2', 'M3', 'M4', 'M5', 'M6', 'L1', 'L2', 'L3', 'L4', 'L5'] }
}))

await step('architecture note', () => store.putContext({
  key: 'nas/architecture',
  category: 'task-context',
  content: [
    'toolbox-nas is a local-first Fastify daemon serving the shared Toolbox widgets.',
    'Request path: index.ts validates bind and token, then buildApp in server.ts installs the',
    'security hooks (constant time token compare, Host and Origin and Sec-Fetch-Site checks),',
    'the routes, and any route modules passed in options.routes. server.ts delegates state to',
    'services.ts, which wraps @toolbox/widgets, persists settings to settings.json with mode',
    '0600 via temp file rename, and keeps the Gmail App Password in the OS credential store.',
    'dashboard.ts holds the single served page (family foundation styling).',
    'From 0.2.0: errors.ts maps client mistakes to 4xx codes, scheduler.ts and notify.ts add',
    'the announcement engine, persist.ts records opt-in state to ToolboxContext scope nas/local.'
  ].join(' ')
}))

for (const track of planIndex.tracks) {
  await step('task nas-100-' + track.id, () => store.startTask({
    taskKey: 'nas-100-' + track.id,
    title: `${track.title} (steps ${track.firstStep}-${track.lastStep})`,
    metadata: { firstStep: track.firstStep, lastStep: track.lastStep, closes: track.closes, owns: track.owns.length }
  }))
  await step('checkpoint nas-100-' + track.id, () => store.checkpointTask({
    taskKey: 'nas-100-' + track.id,
    checkpointKey: 'planned-2026-11-28',
    status: 'pending',
    summary: `${track.deliverables.length} deliverables planned`,
    metadata: { deliverables: track.deliverables }
  }))
}

console.log(report.join('\n'))
await store.close()
console.log(`registered in ${server}/${database} at scope nas/local`)
