/**
 * ToolboxContext persistence for toolbox-nas. Opt-in (TOOLBOX_NAS_SQL=1),
 * best-effort: a store failure returns an errorCode and never throws upward.
 *
 * The persistence package is loaded dynamically (see `persistenceCandidates`) so
 * that a missing `toolbox-persistence` install can never break startup, and the
 * store type is declared locally (`RecorderStore`) instead of imported for the
 * same reason: `npm run typecheck` must pass without the package resolvable.
 *
 * MIGRATION RULE — read before adding a call site:
 *   `store.init()` replays the whole migration set unless it is created with
 *   `migrate: false`. On the reference host the first `agent.ApplyMigration`
 *   statement measured 46 s and any first touch of a distinct statement costs
 *   6-12 s, so NO startup path and NO request path may migrate. Migrations run
 *   only from `scripts/register-nas.mjs`, by design. Everything else — including
 *   `connectStore()` here, `scripts/nas-status.mjs`, `scripts/track-checkpoint.mjs`,
 *   `scripts/record-release.mjs` and `scripts/register-assets.mjs` — must pass
 *   `migrate: false` plus a `sql.commandTimeoutSeconds` inside the 2-60 range the
 *   package accepts. After a timeout the PowerShell host is poisoned
 *   (SQL_RESTART_REQUIRED): retry by building a fresh `createPersistence()`
 *   instance, never by reusing the failed one.
 */
import { createHash, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'

export const NAS_SCOPE = 'nas/local'
export const NAS_APP = 'toolbox-nas'
/** Configuration scope label used by /api/system/info; not a secret. */
export const SQL_TARGET = 'ToolboxContext'

/**
 * `agent.UpsertContext` category list from the store (`CONTEXT_CATEGORIES`).
 * 'note' is the default the recorder uses for free-form memos.
 */
export const CONTEXT_CATEGORIES = ['fact', 'decision', 'task-context', 'environment-resource', 'note', 'reference']
/** `EXECUTION_SOURCES` in the store: the recorder cannot name its own app here. */
export const EXECUTION_SOURCES = ['mcp', 'router', 'desktop']
/** Rows written by this app are findable by metadata.app, not by Source. */
export const EXECUTION_SOURCE = 'desktop'
export const TASK_STATUSES = ['pending', 'in_progress', 'blocked', 'completed', 'failed', 'cancelled']
export const ASSET_KINDS = ['executable', 'archive', 'schema', 'migration', 'license', 'document']
export const CONFIG_CATEGORIES = ['runtime', 'retention', 'limit', 'policy', 'compatibility']

const IDENTIFIER = /^[A-Za-z0-9_.:@/-]{1,256}$/
const ERROR_CODE = /^[A-Z][A-Z0-9_]{0,63}$/
const METADATA_KEY = /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/
/** Mirrors safe-json.mjs: those key names make `safeMetadata` throw outright. */
const UNSAFE_KEYS = new Set([
  'accesstoken', 'apikey', 'authorization', 'body', 'cookie', 'credential', 'credentials',
  'headers', 'message', 'messages', 'oauth', 'password', 'passwd', 'prompt', 'prompttext',
  'refreshtoken', 'response', 'responsebody', 'secret', 'setcookie', 'thoughtsignature', 'token'
])
const UNSAFE_SUFFIX = /(password|passwd|secret|token|credential|authorization|cookie|apikey|signature)$/
/** Anything `assertSafeText` rejects; redact neutralises it before it is sent. */
const SECRET_PATTERNS: Array<[RegExp, string]> = [
  [/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, 'access token redacted'],
  [/\b(?:sk|rk)-[A-Za-z0-9_-]{16,}/g, 'key redacted'],
  [/\bgh[pousr]_[A-Za-z0-9]{20,}/g, 'key redacted'],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}/g, 'key redacted'],
  [/\bxox[baprs]-[A-Za-z0-9-]{10,}/g, 'key redacted'],
  [/\bAKIA[0-9A-Z]{16}\b/g, 'key id redacted'],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, 'jwt redacted'],
  [/\bom-[A-Za-z0-9_-]{12,}/g, 'message id redacted'],
  [/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g, 'private key redacted'],
  [/([a-z][a-z0-9+.-]*:\/\/)[^\s/@:]+:[^\s/@]+@/gi, '$1redacted@'],
  [/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, 'address redacted']
]

const MAX_META_STRING = 1_000
const MAX_CONTENT = 7_800
const MAX_META_DEPTH = 6
const MAX_META_ITEMS = 100
/** Kept below the store's 16 384-byte budget so headroom covers escaping. */
const MAX_META_BYTES = 12_000

/** Liveness reads `TOOLBOX_NAS_SQL`; anything else must not enable writes. */
export function sqlEnabled(): boolean {
  return process.env.TOOLBOX_NAS_SQL === '1'
}

/** The package accepts 2-60 and the 20 s default is too small on this host. */
export function sqlTimeoutSeconds(): number {
  const raw = Number(process.env.TOOLBOX_NAS_SQL_TIMEOUT ?? 55)
  return Number.isFinite(raw) ? Math.min(60, Math.max(2, Math.round(raw))) : 55
}

export interface RecorderStore {
  init(): Promise<void>
  close(): Promise<void>
  status?(): Record<string, unknown>
  putContext(input: { key: string; category: string; content: string; metadata?: Record<string, unknown> }): Promise<unknown>
  putConfiguration(input: { configKey: string; category: string; value: Record<string, unknown>; schemaVersion: number }): Promise<unknown>
  startTask(input: { taskKey: string; title: string; metadata?: Record<string, unknown> }): Promise<unknown>
  checkpointTask(input: { taskKey: string; checkpointKey: string; status: string; summary: string; metadata?: Record<string, unknown> }): Promise<unknown>
  recordToolExecution(input: Record<string, unknown>): Promise<unknown>
  recordAsset(input: Record<string, unknown>): Promise<unknown>
  recordReleaseEvidence(input: Record<string, unknown>): Promise<unknown>
}

interface PersistenceFactory {
  (options: Record<string, unknown>): RecorderStore
}

export interface Persisted<T> {
  persisted: boolean
  errorCode?: string
}

export type HeartbeatOutcome = 'ok' | 'error' | 'denied' | 'cancelled'

export interface Heartbeat {
  route: string
  ms: number
  outcome: HeartbeatOutcome
  statusCode?: number
  errorCode?: string
}

export type Recorder = ReturnType<typeof createRecorder>

/** Every string that reaches the store is scrubbed; every object is sanitised. */
export function redact<T>(value: T): T {
  return visit(value, 0, { bytes: 0 }) as T
}

function visit(value: unknown, depth: number, budget: { bytes: number }): unknown {
  if (value === null || value === undefined) return null
  if (typeof value === 'boolean') return value
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'bigint') return String(value)
  if (typeof value === 'string') return scrub(value, depth === 0 ? MAX_CONTENT : MAX_META_STRING, budget)
  if (value instanceof Date) return value.toISOString()
  if (Array.isArray(value)) {
    if (depth >= MAX_META_DEPTH) return '[truncated]'
    return value.slice(0, MAX_META_ITEMS).map((entry) => visit(entry, depth + 1, budget))
  }
  if (typeof value !== 'object') return null
  if (depth >= MAX_META_DEPTH) return '[truncated]'
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) return null
  const out: Record<string, unknown> = {}
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    const normalized = key.replace(/[_-]/g, '').toLowerCase()
    // Dropped silently: echoing the key name would itself disclose what it held.
    if (UNSAFE_KEYS.has(normalized) || UNSAFE_SUFFIX.test(normalized) || !METADATA_KEY.test(key)) continue
    out[key] = visit(entry, depth + 1, budget)
  }
  return out
}

function scrub(text: string, maxLength: number, budget: { bytes: number }): string {
  let result = text
  for (const [pattern, replacement] of SECRET_PATTERNS) result = result.replace(pattern, replacement)
  result = result.trim()
  if (budget.bytes >= MAX_META_BYTES) return '[budget]'
  const room = MAX_META_BYTES - budget.bytes
  if (result.length > maxLength) result = result.slice(0, maxLength)
  if (result.length > room) result = result.slice(0, Math.max(0, room))
  budget.bytes += result.length
  return result
}

/** Credential-shaped prose is reworded so `assertSafeText` accepts it. */
export function scrubText(text: string, maxLength = MAX_CONTENT): string {
  return redact(text.slice(0, maxLength + 200))
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength)
}

function identifierOr(value: string, fallback: string): string | null {
  const trimmed = String(value ?? '').trim()
  return trimmed && IDENTIFIER.test(trimmed) ? trimmed.slice(0, 256) : fallback
}

function code(cause: unknown): string {
  const raw = cause && typeof cause === 'object' ? (cause as { code?: unknown }).code : undefined
  return typeof raw === 'string' && ERROR_CODE.test(raw) ? raw : 'PERSISTENCE_ERROR'
}

/**
 * Best-effort recorder. `enabled` is the conjunction of the caller's flag and a
 * live store, so a disabled recorder is a pure no-op that still answers in the
 * same shape — routes can await it unconditionally.
 */
export function createRecorder(options: { enabled: boolean; store?: RecorderStore | null }) {
  const store = options.store ?? null
  const on = options.enabled && Boolean(store)
  let lastError: string | null = null

  function settle<T extends object>(fallback: T, value: unknown, failed = false, errorCode?: string): T & Persisted<unknown> {
    const extra = value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
    if (failed) {
      lastError = errorCode ?? 'PERSISTENCE_ERROR'
      return { ...fallback, ...extra, persisted: false, errorCode: lastError }
    }
    // A store that swallows its own failure answers { persisted: false, errorCode }.
    if (extra.persisted === false) return settle(fallback, value, true, typeof extra.errorCode === 'string' ? extra.errorCode : 'PERSISTENCE_ERROR')
    return { ...fallback, ...extra, persisted: true }
  }

  async function attempt<T extends object>(fallback: T, run: () => Promise<unknown>): Promise<T & Persisted<unknown>> {
    if (!on || !store) return { ...fallback, persisted: false }
    try {
      return settle(fallback, await run())
    } catch (cause) {
      return settle(fallback, null, true, code(cause))
    }
  }

  return {
    get enabled() { return on },
    /** Last failure code, surfaced by /api/system/info as a readiness hint. */
    get lastErrorCode() { return lastError },
    get scope() { return NAS_SCOPE },

    /** One row per API request in agent.ToolExecutions (the store's own best-effort path). */
    async heartbeat(beat: Heartbeat) {
      const path = String(beat.route ?? '').split('?')[0]
      const tool = identifierOr('nas.' + path.replace(/^\/api\//, '').replace(/[^A-Za-z0-9]+/g, '_').slice(0, 48), 'nas.request')
      const beatCode = typeof beat.errorCode === 'string' && ERROR_CODE.test(beat.errorCode) ? beat.errorCode : undefined
      return attempt({ executionId: null as string | null }, () => store!.recordToolExecution({
        executionId: randomUUID(),
        tool,
        // The store rejects any source outside mcp|router|desktop, so the app
        // identity travels in metadata instead: JSON_VALUE(Metadata,'$.app').
        source: EXECUTION_SOURCE,
        status: beat.outcome,
        startedUtc: new Date(Date.now() - Math.max(0, Math.round(beat.ms || 0))).toISOString(),
        durationMs: Math.max(0, Math.min(86_400_000, Math.round(beat.ms || 0))),
        resultBytes: 0,
        errorCode: beatCode,
        metadata: redact({ app: NAS_APP, scope: NAS_SCOPE, route: path.slice(0, 200), statusCode: beat.statusCode ?? null })
      }))
    },

    /** Snapshot of the settings document; credential-ish keys never leave here. */
    async saveSettings(snapshot: Record<string, unknown>) {
      const value = redact(snapshot ?? {}) as Record<string, unknown>
      if (!Object.keys(value).length) return { configKey: null as string | null, persisted: false, errorCode: 'NOTHING_TO_RECORD' }
      return attempt({ configKey: null as string | null }, () => store!.putConfiguration({
        configKey: 'nas/settings-snapshot',
        category: 'runtime',
        value,
        schemaVersion: 2
      }))
    },

    async remember(key: string, content: string, category = 'note', metadata?: Record<string, unknown>) {
      const itemKey = identifierOr('nas/' + String(key ?? '').replace(/^nas\//, ''), '')
      const body = scrubText(String(content ?? ''))
      if (!itemKey || !body) return { key: itemKey ?? null as string | null, persisted: false, errorCode: 'NOTHING_TO_RECORD' }
      const safeCategory = CONTEXT_CATEGORIES.includes(category) ? category : 'note'
      return attempt({ key: itemKey }, () => store!.putContext({
        key: itemKey,
        category: safeCategory,
        content: body.slice(0, MAX_CONTENT),
        metadata: redact({ app: NAS_APP, ...(metadata ?? {}) })
      }))
    },

    async task(taskKey: string, title: string, metadata?: Record<string, unknown>) {
      const key = identifierOr(taskKey.startsWith('nas-') || taskKey.startsWith('nas/') ? taskKey : 'nas-' + taskKey, '')
      const summary = scrubText(title, 500)
      if (!key || !summary) return { taskKey: key || null, persisted: false, errorCode: 'NOTHING_TO_RECORD' }
      return attempt({ taskKey: key }, () => store!.startTask({ taskKey: key, title: summary, metadata: redact({ app: NAS_APP, ...(metadata ?? {}) }) }))
    },

    async checkpoint(taskKey: string, checkpointKey: string, status: string, summary: string, metadata?: Record<string, unknown>) {
      const key = identifierOr(taskKey, '')
      const ckpt = identifierOr(checkpointKey, '')
      const body = scrubText(summary, 2_000)
      if (!key || !ckpt || !body) return { taskKey: key || null, checkpointKey: ckpt || null, persisted: false, errorCode: 'NOTHING_TO_RECORD' }
      const safeStatus = TASK_STATUSES.includes(status) ? status : 'in_progress'
      return attempt({ taskKey: key, checkpointKey: ckpt }, () => store!.checkpointTask({
        taskKey: key, checkpointKey: ckpt, status: safeStatus, summary: body, metadata: redact({ app: NAS_APP, ...(metadata ?? {}) })
      }))
    },

    /** Hashes a file and records it; a missing file degrades like any other failure. */
    async asset(assetKey: string, kind: string, name: string, filePath: string, version: string) {
      const key = identifierOr(assetKey, '')
      if (!key) return { assetKey: null, persisted: false, errorCode: 'NOTHING_TO_RECORD' }
      const safeKind = ASSET_KINDS.includes(kind) ? kind : 'document'
      const fileName = String(name ?? '').trim().slice(0, 256) || 'asset'
      return attempt({ assetKey: key }, async () => {
        const { readFile, stat } = await import('node:fs/promises')
        const bytes = await readFile(filePath)
        const info = await stat(filePath)
        return store!.recordAsset({
          assetKey: key,
          kind: safeKind,
          name: fileName,
          version: String(version ?? '').slice(0, 64) || '0.0.0',
          sha256: createHash('sha256').update(bytes).digest('hex'),
          sizeBytes: info.size,
          // Relative and sanitised: the store rejects absolute or traversal paths.
          relativePath: key.replace(/\//g, '-') + '-' + fileName.replace(/[^A-Za-z0-9_.-]/g, '_'),
          metadata: redact({ app: NAS_APP, declaredKind: kind, originalName: fileName })
        })
      })
    },

    async evidence(evidenceKey: string, environment: string, contractDigest: string, testSummary: Record<string, unknown>) {
      const key = identifierOr(evidenceKey, '')
      const env = identifierOr(environment, '')
      const digest = /^[a-f0-9]{64}$/.test(String(contractDigest ?? '')) ? String(contractDigest) : null
      if (!key || !env) return { evidenceKey: key || null, persisted: false, errorCode: 'NOTHING_TO_RECORD' }
      if (!digest) return { evidenceKey: key, persisted: false, errorCode: 'CONTRACT_DIGEST_INVALID' }
      return attempt({ evidenceKey: key }, () => store!.recordReleaseEvidence({
        evidenceKey: key,
        environment: env,
        contractDigest: digest,
        status: 'verified',
        testSummary: redact(testSummary ?? {}),
        compatibility: [],
        metadata: redact({ app: NAS_APP })
      }))
    },

    /** Cheap, non-throwing readiness probe for /api/system/info. */
    describe() {
      if (!on) return { enabled: false, readiness: 'disabled' as const, lastErrorCode: null, scope: NAS_SCOPE }
      let migrations = false
      try { migrations = Boolean(store!.status?.().ready) } catch { migrations = false }
      return {
        enabled: true,
        readiness: lastError ? ('degraded' as const) : ('ready' as const),
        lastErrorCode: lastError,
        initialized: migrations,
        scope: NAS_SCOPE
      }
    },

    async close() {
      if (!on || !store) return
      try { await store.close() } catch { /* already gone */ }
    }
  }
}

/** Ordered resolution: explicit env path, installed package, sibling checkouts. */
export function persistenceCandidates(): string[] {
  const here = dirname(fileURLToPath(import.meta.url))
  const from = process.env.TOOLBOX_PERSISTENCE
  const candidates: string[] = []
  if (from) candidates.push(from)
  candidates.push('toolbox-persistence')
  candidates.push(resolve(here, '..', '..', 'toolbox-persistence', 'src', 'store.mjs'))
  candidates.push(resolve(process.cwd(), '..', 'toolbox-persistence', 'src', 'store.mjs'))
  return candidates
}

async function loadFactory(): Promise<PersistenceFactory | null> {
  for (const candidate of persistenceCandidates()) {
    const absolute = resolve(candidate)
    const isPath = candidate.includes('/') || candidate.includes('\\') || candidate.endsWith('.mjs')
    if (isPath && !existsSync(absolute)) continue
    const specifier = isPath ? pathToFileURL(absolute).href : candidate
    try {
      // Variable specifier: TypeScript does not resolve this at compile time, so a
      // missing package is a runtime miss, never a build error.
      const mod = (await import(specifier)) as { createPersistence?: PersistenceFactory }
      if (typeof mod.createPersistence === 'function') return mod.createPersistence
    } catch { /* try the next candidate */ }
  }
  return null
}

/**
 * Connect to ToolboxContext when the operator opted in. Never throws and never
 * migrates: a null return simply means the daemon runs without a SQL footprint.
 * A retry must call this again — a store whose first statement timed out is dead.
 */
export async function connectStore(): Promise<RecorderStore | null> {
  if (!sqlEnabled()) return null
  const factory = await loadFactory()
  if (!factory) return null
  let store: RecorderStore | null = null
  try {
    store = factory({
      app: NAS_APP,
      version: process.env.TOOLBOX_NAS_VERSION ?? '0.2.0',
      scope: NAS_SCOPE,
      migrate: false,
      logger: { warn: () => {}, info: () => {}, error: () => {} },
      sql: {
        server: process.env.TOOLBOX_NAS_SQL_SERVER ?? 'localhost',
        database: process.env.TOOLBOX_NAS_SQL_DATABASE ?? SQL_TARGET,
        commandTimeoutSeconds: sqlTimeoutSeconds()
      }
    })
    await store.init()
    return store
  } catch {
    try { await store?.close() } catch { /* poisoned host, drop it */ }
    return null
  }
}
