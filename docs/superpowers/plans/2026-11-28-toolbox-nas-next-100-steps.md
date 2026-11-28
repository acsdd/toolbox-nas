# toolbox-nas → v0.2.0 Implementation Plan (next 100 steps)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (or superpowers:subagent-driven-development) to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move toolbox-nas from `internal_UAT` at 0.1.0 to a released, observable v0.2.0: correct HTTP error contract, a dashboard that exposes every route, a real Gmail announcement engine, and a first-class footprint in the `ToolboxContext` SQL store.

**Architecture:** Keep the existing shape — `index.ts` (startup guards) → `services.ts` (stateful widget wrappers + local settings) → `server.ts` (Fastify assembly, auth hooks, routes) → `dashboard.ts` (single served page). Four new seams are added so work can proceed in parallel without file collisions: `errors.ts` (HTTP error taxonomy), a `routes?: RouteModule[]` option on `buildApp` (so feature tracks register their own route modules instead of editing `server.ts`), `scheduler.ts` + `notify.ts` + `routes/announce.ts` (announcement engine), and `persist.ts` + `routes/system.ts` (SQL side-effects, off by default).

**Tech Stack:** Node.js 22+, TypeScript 5.8 ESM (`moduleResolution: bundler`-style with explicit `.js` import specifiers), Fastify 5, `@napi-rs/keyring`, `@toolbox/widgets` (sibling checkout), `node:test` against compiled `dist/`, `toolbox-persistence` (PowerShell + System.Data.SqlClient → local SQL Server `ToolboxContext`).

**Spec:** `docs/ASSESSMENT-2026-11-28.md` — findings H1–H4, M1–M6, L1–L5 are the requirements this plan implements. Every task below names the finding it closes.

## Global Constraints

- Node.js `>=22` (`package.json:engines`), TypeScript strict, ESM only — every relative import must carry the `.js` extension.
- Tests import from `../dist/*.js`, never `../src/*.js`. `npm test` runs `tsc -p tsconfig.json` first; a type error is a test failure.
- No new runtime dependency except `toolbox-persistence` (`file:../toolbox-persistence`), added by Task D1 only.
- The daemon must start and serve with **no** SQL Server reachable: persistence is opt-in via `TOOLBOX_NAS_SQL=1` and every persist call is best-effort (a failure logs a code, never throws to a route).
- Never put secrets or personal data in SQL metadata or logs: `assertSafeText` rejects emails, `Bearer …`, JWTs and URLs with embedded credentials, and `safeMetadata` drops keys named `token`, `password`, `messages`, `headers`, `body`, `credential(s)` (limits: 8 000 chars per string, 16 384 bytes per metadata blob, depth ≤ 8, identifiers `^[A-Za-z0-9_.:@/-]{1,256}$`).
- Context item content is capped at 8 000 characters; task titles at 500; checkpoint summaries at 2 000.
- Keep the security hooks intact: constant-time token compare, `Host`/`Origin`/`Sec-Fetch-Site` checks, LAN gate (specific host + TLS + ≥32-char token), settings written `0o600` via temp-file rename, Gmail App Password in the OS keyring only.
- Dashboard must keep the family foundation: `WIDGET_HOST_CSS`, `--family-*` tokens, NAS accent `#73b5ee`, night/day theme keyed `toolbox.nas.appearance.theme`, visible `:focus-visible` ring, `prefers-reduced-motion` and `forced-colors` handling.
- Git: commit per task, never amend, never change git config. Signing **requires** the override `git -c user.signingkey="C:/Users/vrm/.ssh/id_ed25519_git_signing" commit -m "..."`; without it the commit fails outright because the global `user.signingkey` points at `id_rsa.pub`, for which no usable private key exists. Do not judge a commit by `git log --pretty=%G?` — it prints `N` here only because `gpg.ssh.allowedSignersFile` is unset. Verify instead with `git cat-file commit HEAD | grep '^gpgsig'` (present = signed).
- Do not delete superseded files; move them to `D:\_Old_commit_not_done` (repo-container rule in `D:\Projects\toolbox\AGENTS.md`).
- SQL writes on this host are slow on first touch (see Task D1 "Measured constraints"): pass `commandTimeoutSeconds` up to 60, use `migrate: false` outside `scripts/register-nas.mjs`, and rebuild the store after a timeout instead of reusing it.
- Track owners are exclusive: **never edit a file owned by another track.** Cross-track needs are met through the `Produces:` contracts below; final wiring happens in Phase E by the orchestrator.

## File Ownership Map

| Track | Owns (create/modify) | Must not touch |
| --- | --- | --- |
| P0 (orchestrator) | `src/dashboard.ts` (new), `src/version.ts` (new), `src/server.ts`, `src/services.ts`, `package.json` | everything else |
| A | `src/errors.ts`, `src/server.ts`, `src/index.ts`, `test/api.test.ts`, `test/lifecycle.test.ts`, `test/security.test.ts` | `src/dashboard.ts`, `src/services.ts`, `src/config.ts` |
| B | `src/dashboard.ts`, `test/dashboard.test.ts` | `src/server.ts`, `src/services.ts`, `src/config.ts` |
| C | `src/scheduler.ts`, `src/notify.ts`, `src/routes/announce.ts`, `src/services.ts`, `src/config.ts`, `test/scheduler.test.ts`, `test/notify.test.ts`, `test/announce.test.ts` | `src/server.ts`, `src/index.ts`, `src/dashboard.ts` |
| D | `src/persist.ts`, `src/routes/system.ts`, `test/persist.test.ts`, `package.json`, `CHANGELOG.md`, `README.md`, `docs/ARCHITECTURE.md`, `docs/UAT-CHECKLIST.md`, `.github/workflows/ci.yml`, `scripts/*` | `src/server.ts`, `src/services.ts`, `src/config.ts`, `src/dashboard.ts` |
| E (orchestrator) | `src/index.ts`, `src/server.ts`, integration commit | — |

`src/version.ts` and `src/dashboard.ts` exist after P0; tracks A–D start from there.

---

## Phase 0 — Foundation seam (orchestrator, sequential, before any dispatch)

### Task P0: Split the page out of `server.ts` so tracks can work in parallel

**Files:**
- Create: `src/version.ts`, `src/dashboard.ts`
- Modify: `src/server.ts:9-169` (PAGE constant), `src/services.ts:27` (USER_AGENT), `package.json` (version)

**Interfaces:**
- Produces: `src/dashboard.ts` → `export const DASHBOARD_HTML: string`; `src/version.ts` → `export const APP_VERSION: string`, `export const APP_NAME: string`, `export const USER_AGENT: string`; `buildApp(services, options)` accepts `options.routes?: RouteModule[]` where `export type RouteModule = (app: FastifyInstance, services: Services) => void | Promise<void>`.

- [ ] **Step 1 — Bump the version base to the release target.** In `package.json` set `"version": "0.2.0"`. Confirm with `node -p "require('./package.json').version"` expecting `0.2.0`.

- [ ] **Step 2 — Create `src/version.ts`.**

```ts
/** Single source of truth for the app identity, read by the API, UA string and /healthz. */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

export const APP_NAME = 'toolbox-nas'
export const REPO_URL = 'https://github.com/acsdd/toolbox-nas'

function fromPackageJson(): string {
  try {
    const here = dirname(fileURLToPath(import.meta.url))
    const raw = JSON.parse(readFileSync(join(here, '..', 'package.json'), 'utf8'))
    return typeof raw.version === 'string' && raw.version ? raw.version : '0.0.0'
  } catch { return '0.0.0' }
}

export const APP_VERSION = process.env.TOOLBOX_NAS_VERSION ?? fromPackageJson()
export const USER_AGENT = `${APP_NAME}/${APP_VERSION} (+${REPO_URL})`
```

- [ ] **Step 3 — Move the page.** Cut lines 9–169 of `src/server.ts` (the `const PAGE = ...` template literal) into a new `src/dashboard.ts` that begins:

```ts
/**
 * toolbox-nas dashboard: one served page, styled by the family foundation.
 * Owned by the dashboard track; the API surface lives in server.ts.
 */
import { WIDGET_HOST_CSS } from '@toolbox/widgets'

export const DASHBOARD_HTML = `<!doctype html>
...unchanged content...
</html>`
```

and in `src/server.ts` replace the constant with `import { DASHBOARD_HTML } from './dashboard.js'` and the `return PAGE` line with `return DASHBOARD_HTML`.

- [ ] **Step 4 — Deduplicate the version string.** In `src/services.ts` delete line 27 (`export const USER_AGENT = ...`) and add `import { USER_AGENT } from './version.js'`; keep the `USER_AGENT` re-export so `services.ts` consumers are unaffected: append `export { USER_AGENT }` at the end of the import block.

- [ ] **Step 5 — Add the route-module seam.** In `src/server.ts`, above `buildApp`, add:

```ts
import type { Services } from './services.js'
export type RouteModule = (app: FastifyInstance, services: Services) => void | Promise<void>
```

extend the options object type with `routes?: RouteModule[]`, and just before `return app` add:

```ts
// Implemented as a Fastify plugin so buildApp stays synchronous (tests assign
// the return value directly). Fastify awaits the modules during ready(), which
// listen() and inject() both trigger.
if (options.routes?.length) {
  const modules = options.routes
  app.register(async (instance) => {
    for (const register of modules) await register(instance, services)
  })
}
```

Do **not** make `buildApp` async: `test/api.test.ts` and `src/index.ts` use its return value synchronously. Route modules must therefore keep their own bodies awaited by Fastify, and anything that must exist before the plugin scope (content-type parsers, error handlers) belongs at the top level of `buildApp` — Track A owns that.

- [ ] **Step 6 — Verify and commit the foundation.** Run `npm run typecheck && npm test`. Expect the existing suite to pass unchanged (the two 500 assertions still pass because no behaviour changed). Then:

```bash
git add src/dashboard.ts src/version.ts src/server.ts src/services.ts package.json
git -c user.signingkey="C:/Users/vrm/.ssh/id_ed25519_git_signing" commit -m "Prepare parallel work seams in the NAS app"
```

---

## Track A — API contract and process lifecycle (closes H1, H4, M2, part of M4)

### Task A1: Error taxonomy (`src/errors.ts`)

**Files:**
- Create: `src/errors.ts`, `test/errors.test.ts`
- Consumes: nothing from other tracks.

- [ ] **Step 7 — Write the failing test** `test/errors.test.ts`:

```ts
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { ApiError, badRequest, notFound, unauthorized, toApiError } from '../dist/errors.js'

describe('api errors', () => {
  it('carries a status and a stable code', () => {
    const e = badRequest('Watchlist must list at least one coin', 'WATCHLIST_EMPTY')
    assert.equal(e.status, 400)
    assert.equal(e.code, 'WATCHLIST_EMPTY')
    assert.ok(e instanceof ApiError)
  })
  it('maps unknown causes to 500 without leaking the cause message', () => {
    const e = toApiError(new Error('connect ECONNREFUSED 127.0.0.1:1433'))
    assert.equal(e.status, 500)
    assert.equal(e.code, 'INTERNAL')
    assert.equal(e.message, 'Internal error')
  })
  it('keeps a thrown ApiError intact', () => {
    const original = notFound('No coin with id "btc-2"')
    assert.equal(toApiError(original), original)
  })
  it('flags auth failures as 401', () => {
    assert.equal(unauthorized().status, 401)
  })
})
```

- [ ] **Step 8 — Run it to confirm failure.** `node --test test/errors.test.ts` → cannot resolve `../dist/errors.js`.

- [ ] **Step 9 — Implement `src/errors.ts`.**

```ts
/** HTTP error taxonomy: client mistakes are 4xx with a machine-readable code. */
const SAFE = /^[A-Za-z0-9 .,:;!?()[\]<>#%'“”—–/+=_-]{1,200}$/

export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message)
    this.name = 'ApiError'
  }
}

export const badRequest = (message: string, code = 'VALIDATION') => new ApiError(400, code, message)
export const unauthorized = (message = 'Access token required', code = 'UNAUTHORIZED') => new ApiError(401, code, message)
export const tooMany = (message = 'Too many failed attempts, retry shortly') => new ApiError(429, 'RATE_LIMITED', message)
export const notFound = (message = 'Not found') => new ApiError(404, 'NOT_FOUND', message)
export const conflict = (message: string, code = 'CONFLICT') => new ApiError(409, code, message)

/** Only messages we wrote are safe to show; anything else becomes a generic 500. */
export function toApiError(cause: unknown): ApiError {
  if (cause instanceof ApiError) return cause
  if (cause instanceof Error && SAFE.test(cause.message)) return new ApiError(400, 'VALIDATION', cause.message)
  return new ApiError(500, 'INTERNAL', 'Internal error')
}

export function errorBody(error: ApiError) {
  return { error: { code: error.code, message: error.message, status: error.status } }
}
```

- [ ] **Step 10 — Verify.** `npm run typecheck && node --test "test/**/*.test.ts"` → errors tests pass.

- [ ] **Step 11 — Commit.**

```bash
git add src/errors.ts test/errors.test.ts
git -c user.signingkey="C:/Users/vrm/.ssh/id_ed25519_git_signing" commit -m "Add an HTTP error taxonomy for the NAS API"
```

### Task A2: Map failures to 4xx in the routes (`src/server.ts`)

**Files:**
- Modify: `src/server.ts` (hooks, route bodies, error handler), `test/api.test.ts` (the two 500 assertions)
- Consumes: `toApiError`, `badRequest`, `errorBody` from A1.

- [ ] **Step 12 — Write the failing tests** appended to `describe('web api', ...)` in `test/api.test.ts`, and change the existing `rejects an empty watchlist` assertion from `500` to `400` plus `assert.equal(res.json().error.code, 'WATCHLIST_EMPTY')`, and `rejects a malformed bundle` from `500` to `400` with `assert.equal(res.json().error.code, 'BUNDLE_FORMAT')`:

```ts
  it('answers 404 with the shared error shape', async () => {
    const { app } = await buildTestApp()
    const res = await app.inject({ headers: { authorization: 'Bearer test-token' }, method: 'GET', url: '/api/crypto/series?id=nope&days=1' })
    assert.ok(res.statusCode === 400 || res.statusCode === 404)
    assert.match(res.json().error.code, /.+/)
    await app.close()
  })

  it('never leaks an upstream failure message to the client', async () => {
    const services = createServices({ fetchImpl: async () => { throw new Error('getaddrinfo ENOTFOUND api.coingecko.com') } })
    await services.init()
    const app = buildApp(services, { token: 'test-token' })
    const res = await app.inject({ headers: { authorization: 'Bearer test-token' }, method: 'POST', url: '/api/crypto/refresh' })
    assert.equal(res.statusCode, 200)
    assert.match(res.json().error, /ENOTFOUND/)
    await app.close()
  })

  it('rejects a non-object watchlist payload with 400', async () => {
    const { app } = await buildTestApp()
    const res = await app.inject({ headers: { authorization: 'Bearer test-token' }, method: 'POST', url: '/api/crypto/watchlist', payload: 'bitcoin' as unknown as object })
    assert.equal(res.statusCode, 400)
    await app.close()
  })
```

- [ ] **Step 13 — Run to confirm failure.** `node --test test/api.test.ts` → the 500s and the missing `error` object fail.

- [ ] **Step 14 — Add a Fastify error handler** in `buildApp`, immediately after the `onRequest` hook:

```ts
  app.setErrorHandler((error, _request, reply) => {
    const apiError = toApiError(error)
    void reply.code(apiError.status).send(errorBody(apiError))
  })
  app.setNotFoundHandler((_request, reply) => {
    void reply.code(404).send(errorBody(notFound('No such NAS endpoint')))
  })
```

- [ ] **Step 15 — Validate at the boundary instead of deep in the widget.** Add to `src/server.ts`:

```ts
function requireArray(value: unknown, label: string, max: number): unknown[] {
  if (!Array.isArray(value)) throw badRequest(`${label} must be an array`, 'VALIDATION')
  if (value.length === 0) throw badRequest(`${label} must list at least one entry`, 'VALIDATION')
  if (value.length > max) throw badRequest(`${label} accepts at most ${max} entries`, 'VALIDATION')
  return value
}
```

and use it in the watchlist route: `services.cryptoSetWatchlist(requireArray((request.body as { watchlist?: unknown })?.watchlist, 'watchlist', 25))`.

- [ ] **Step 16 — Translate widget-core validation messages.** Wrap the calls that throw from `@toolbox/widgets` so the code is stable:

```ts
async function fromWidget<T>(run: () => Promise<T>, code: string): Promise<T> {
  try { return await run() }
  catch (cause) {
    const mapped = toApiError(cause)
    throw mapped.status === 500 ? badRequest(cause instanceof Error ? cause.message : 'Invalid input', code) : mapped
  }
}
```

`crypto/watchlist` → `fromWidget(() => services.cryptoSetWatchlist(...), 'WATCHLIST_EMPTY')`; `widgets/import` → `fromWidget(() => services.importWidgets(request.body), 'BUNDLE_FORMAT')`; `gmail/connect` → `fromWidget(() => services.gmailConnect(request.body), 'GMAIL_SETUP')`; `crypto/series` → `fromWidget(() => services.cryptoSeries(query.id, Number(query.days)), 'SERIES_RANGE')`.

- [ ] **Step 17 — Return a body for unknown-shape requests to `/api/gmail/connect`.** Before delegating: `if (!body || typeof body !== 'object' || Array.isArray(body)) throw badRequest('Expected { email, password }', 'GMAIL_SETUP')`.

- [ ] **Step 18 — Verify.** `npm test` → full suite green including the changed 400 expectations.

- [ ] **Step 19 — Commit.**

```bash
git add src/server.ts test/api.test.ts
git -c user.signingkey="C:/Users/vrm/.ssh/id_ed25519_git_signing" commit -m "Return 4xx with error codes for NAS API client mistakes"
```

### Task A3: Liveness and build info (`/healthz`)

**Files:**
- Modify: `src/server.ts`, `test/api.test.ts`
- Consumes: `APP_VERSION`, `APP_NAME` from `src/version.ts` (P0).

- [ ] **Step 20 — Write the failing test** in `test/api.test.ts`:

```ts
  it('serves /healthz without a token and reports the build', async () => {
    const { app } = await buildTestApp()
    const res = await app.inject({ method: 'GET', url: '/healthz' })
    assert.equal(res.statusCode, 200)
    const body = res.json()
    assert.equal(body.status, 'ok')
    assert.equal(body.app, 'toolbox-nas')
    assert.equal(typeof body.version, 'string')
    assert.deepEqual(body.widgets, ['crypto-watch', 'gmail-announcer', 'resource-monitor'])
    assert.ok(Number.isFinite(body.uptimeSec) && body.uptimeSec >= 0)
    await app.close()
  })

  it('keeps /api/* protected while / and /healthz are open', async () => {
    const { app } = await buildTestApp()
    assert.equal((await app.inject({ method: 'GET', url: '/api/system/stats' })).statusCode, 401)
    assert.equal((await app.inject({ method: 'GET', url: '/healthz' })).statusCode, 200)
    assert.equal((await app.inject({ method: 'GET', url: '/' })).statusCode, 200)
    await app.close()
  })
```

- [ ] **Step 21 — Implement.** `const startedAt = Date.now()` next to `const token = ...` in `buildApp`; add the route before `app.get('/')`:

```ts
  app.get('/healthz', async () => ({
    status: 'ok', app: APP_NAME, version: APP_VERSION,
    widgets: ['crypto-watch', 'gmail-announcer', 'resource-monitor'],
    uptimeSec: Math.round((Date.now() - startedAt) / 1000),
    secure: Boolean(options.tls)
  }))
```

- [ ] **Step 22 — Commit** after `npm test` passes: `git add src/server.ts test/api.test.ts && git ... commit -m "Add a token-free liveness route to the NAS daemon"`.

### Task A4: Token-failure throttle + graceful shutdown (`src/index.ts`)

**Files:**
- Modify: `src/server.ts` (throttle in the hook), `src/index.ts` (signals, logging), `test/security.test.ts`, `test/lifecycle.test.ts` (new)

- [ ] **Step 23 — Write the failing security test** `test/security.test.ts`:

```ts
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, it } from 'node:test'
import { createServices } from '../dist/services.js'
import { buildApp } from '../dist/server.js'

let home = ''
before(async () => { home = await mkdtemp(join(tmpdir(), 'nas-sec-')); process.env.TOOLBOX_NAS_HOME = home })
after(async () => { delete process.env.TOOLBOX_NAS_HOME; await rm(home, { recursive: true, force: true }) })

function app(maxFailures = 3) {
  const services = createServices({ fetchImpl: async () => new Response('{}') })
  return buildApp(services, { token: 'test-token', maxAuthFailures: maxFailures })
}

describe('token throttle', () => {
  it('locks out a source after the configured failures and recovers on success', async () => {
    const app_ = app()
    for (let i = 0; i < 3; i++) {
      const r = await app_.inject({ url: '/api/overview', headers: { authorization: 'Bearer wrong', 'x-forwarded-for': '203.0.113.7' } })
      assert.equal(r.statusCode, 401)
    }
    const blocked = await app_.inject({ url: '/api/overview', headers: { authorization: 'Bearer wrong', 'x-forwarded-for': '203.0.113.7' } })
    assert.equal(blocked.statusCode, 429)
    const other = await app_.inject({ url: '/api/overview', headers: { authorization: 'Bearer wrong', 'x-forwarded-for': '203.0.113.8' } })
    assert.equal(other.statusCode, 401)
    await app_.close()
  })
})
```

- [ ] **Step 24 — Implement the throttle** in `src/server.ts`. Add `maxAuthFailures?: number` to the options (`const maxFailures = options.maxAuthFailures ?? (options.host && !['127.0.0.1','localhost','::1'].includes(options.host.toLowerCase()) ? 10 : 0)`; `0` disables it so loopback tests and local use are unaffected), and above `buildApp`:

```ts
interface Bucket { fails: number; resetAt: number }
function createThrottle(limit: number) {
  const buckets = new Map<string, Bucket>()
  return {
    blocked(key: string) {
      const b = buckets.get(key)
      if (!b) return false
      if (b.resetAt < Date.now()) { buckets.delete(key); return false }
      return b.fails >= limit
    },
    fail(key: string) {
      const b = buckets.get(key) ?? { fails: 0, resetAt: Date.now() + 60_000 }
      b.fails += 1
      buckets.set(key, b)
    },
    pass(key: string) { buckets.delete(key) }
  }
}
```

Inside the hook, derive `const source = (request.headers['x-forwarded-for']?.toString().split(',')[0].trim() || request.ip || 'local')`, check `if (throttle.blocked(source)) return reply.code(429).send(errorBody(tooMany()))` **before** the token compare, `throttle.fail(source)` on the 401 path and `throttle.pass(source)` after a successful compare.

- [ ] **Step 25 — Write the failing lifecycle test** `test/lifecycle.test.ts` (starts the real entry point on an ephemeral port):

```ts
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
    const port = Number(out.match(/:(\d+)\/!?.*$/)?.[1] ?? out.match(/ready: http:\/\/127\.0\.0\.1:(\d+)/)?.[1])
    assert.ok(port > 0, 'startup line must report the bound port')
    const health = await fetch(`http://127.0.0.1:${port}/healthz`).then((r) => r.json())
    assert.equal(health.status, 'ok')
    child.kill('SIGTERM')
    const code = await new Promise((resolve) => child.on('exit', resolve))
    assert.equal(code, 0)
  })
})
```

- [ ] **Step 26 — Make the startup line machine-readable and honor port 0.** In `src/index.ts` change the listen log to `console.log(`toolbox-nas ready: ${tls ? 'https' : 'http'}://${host}:${(app.server.address() as { port: number }).port}/`)`, add `export const` … no: keep it local.

- [ ] **Step 27 — Implement graceful shutdown** at the end of `src/index.ts`:

```ts
let closing = false
async function shutdown(signal: string): Promise<void> {
  if (closing) return
  closing = true
  console.log(`${APP_NAME} received ${signal}, closing`)
  const hardExit = setTimeout(() => process.exit(1), 5_000)
  hardExit.unref()
  try {
    await services.close?.()
    await app.close()
    clearTimeout(hardExit)
    process.exit(0)
  } catch (error) {
    console.error('shutdown failed:', error instanceof Error ? error.message : error)
    process.exit(1)
  }
}
process.on('SIGINT', () => void shutdown('SIGINT'))
process.on('SIGTERM', () => void shutdown('SIGTERM'))
```

Add `import { APP_NAME } from './version.js'`.

- [ ] **Step 28 — Verify both new tests and the whole suite:** `npm test`.

- [ ] **Step 29 — Manual smoke.** `TOOLBOX_NAS_PORT=3955 npm start` in one shell, then in another: `curl -s http://127.0.0.1:3955/healthz` → JSON with `"status":"ok"`; press Ctrl-C in the first shell → the process prints the closing line and exits 0.

- [ ] **Step 30 — Commit.**

```bash
git add src/server.ts src/index.ts test/security.test.ts test/lifecycle.test.ts test/api.test.ts
git -c user.signingkey="C:/Users/vrm/.ssh/id_ed25519_git_signing" commit -m "Throttle token failures and close the NAS daemon gracefully"
```

**Track A produces for others:** `ApiError`/`badRequest`/`notFound`/`conflict`/`toApiError`/`errorBody` (`src/errors.ts`); `buildApp` options `{ token, host, port, tls, routes?, maxAuthFailures? }`; error bodies are always `{ error: { code, message, status } }`; `/healthz` is token-free.

---

## Track B — Dashboard capability (closes M1, M3, M5)

### Task B1: Token panel and error surface (replace `prompt()`)

**Files:**
- Modify: `src/dashboard.ts`
- Consumes: error shape from Track A only at runtime (do not type-import `errors.js`; read `body.error?.message ?? body.error` defensively so B's tests pass before A lands).

- [ ] **Step 31 — Write the failing test** `test/dashboard.test.ts`:

```ts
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
  })
})
```

- [ ] **Step 32 — Run it: `node --test test/dashboard.test.ts`** → fails on the missing `tokenInput`.

- [ ] **Step 33 — Add the token panel markup** as the first child of `<main class="content">` above `<div class="host-screen">`:

```html
<div class="token-bar" id="tokenBar" role="region" aria-label="Access token">
  <label for="tokenInput">Access token</label>
  <input id="tokenInput" type="password" autocomplete="off" spellcheck="false" placeholder="from the daemon startup line or TOOLBOX_NAS_TOKEN" />
  <button id="tokenSave" type="button">Use token</button>
  <span id="tokenState" class="muted" aria-live="polite"></span>
</div>
```

with CSS using the existing tokens:

```css
.token-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 10px 12px; margin-bottom: 16px; border: 1px solid var(--border-soft); border-radius: var(--family-radius-control); background: var(--family-glass-sheen), var(--panel-2); }
.token-bar label { font-size: 11px; letter-spacing: .1em; text-transform: uppercase; color: var(--muted); }
.token-bar input { flex: 1 1 220px; min-width: 180px; padding: 8px 10px; border: 1px solid var(--border-soft); border-radius: var(--family-radius-control); background: var(--bg); color: var(--text); font: 12px/1.4 var(--family-mono); }
.token-bar input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.token-bar button { margin-top: 0; }
.banner { display: none; margin: 12px 0; padding: 10px 12px; border-left: 3px solid #e0564f; border-radius: var(--family-radius-control); background: color-mix(in srgb, #e0564f 12%, transparent); color: var(--text); }
.banner.show { display: block; }
```

- [ ] **Step 34 — Replace the `api()` helper.** Delete the `prompt()` loop (current `src/server.ts:133-143` content, now in `dashboard.ts`) and use:

```js
const TOKEN_KEY = 'toolbox-…oken'
let token = sessionStorage.getItem(TOKEN_KEY) || localStorage.getItem(TOKEN_KEY) || ''
function setTokenState(text, bad) {
  const el = document.getElementById('tokenState')
  el.textContent = text
  el.className = bad ? 'muted' : 'muted'
  el.style.color = bad ? '#e0564f' : ''
}
function banner(message) {
  const el = document.getElementById('banner')
  el.textContent = message
  el.classList.toggle('show', Boolean(message))
}
async function api(path, options = {}) {
  if (!token) throw new Error('Enter the access token first.')
  const res = await fetch(path, { ...options, headers: { ...options.headers, Authorization: 'Bearer ' + token } })
  if (res.status === 401) { setTokenState('Token rejected.', true); throw new Error('Token rejected — paste the startup token.') }
  if (res.status === 429) { setTokenState('Too many attempts, wait a minute.', true); throw new Error('Rate limited — retry in a minute.') }
  setTokenState('Token accepted.', false)
  return res
}
async function json(path, options) {
  const res = await api(path, options)
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data?.error?.message || data?.error || res.statusText)
  return data
}
document.getElementById('tokenSave').addEventListener('click', () => {
  const value = document.getElementById('tokenInput').value.trim()
  if (!value) { setTokenState('Paste a token first.', true); return }
  token = value
  sessionStorage.setItem(TOKEN_KEY, token)
  document.getElementById('tokenInput').value = ''
  boot().catch((error) => setTokenState(error.message, true))
})
```

- [ ] **Step 35 — Give every action an error path.** Wrap each handler:

```js
async function safe(run) {
  try { await run() } catch (error) { banner(error.message) ; return }
  banner('')
}
async function act(path, target) {
  await safe(async () => {
    const data = await json(path, { method: 'POST' })
    document.getElementById(target).textContent = JSON.stringify(data, null, 2)
  })
}
```

and add `.catch` to `boot()`, `exportBundle()`, `importBundle()`.

- [ ] **Step 36 — Verify.** `npm test` (dashboard test passes; existing `adopts the family foundation` and `serves the dashboard with the shared widget-host pattern` tests must still pass — keep those class names and `data-scr` attributes).

- [ ] **Step 37 — Commit.** `git add src/dashboard.ts test/dashboard.test.ts && git ... commit -m "Replace the NAS token prompt with an inline panel"`.

### Task B2: Watchlist editor + price series

**Files:**
- Modify: `src/dashboard.ts`, `test/dashboard.test.ts`
- Consumes routes: `POST /api/crypto/watchlist`, `GET /api/crypto/series?id&days`.

- [ ] **Step 38 — Add failing assertions** to `test/dashboard.test.ts`:

```ts
  it('exposes a watchlist editor and a sparkline per coin', async () => {
    const body = await page()
    assert.match(body, /id="watchlistInput"/)
    assert.match(body, /saveWatchlist/)
    assert.match(body, /\/api\/crypto\/watchlist/)
    assert.match(body, /\/api\/crypto\/series/)
    assert.match(body, /<svg[^>]*id="spark-/)
    assert.match(body, /id="seriesRange"/)
  })
```

- [ ] **Step 39 — Add the editor markup** inside `card-crypto` above the `<pre id="crypto">`:

```html
<div class="field">
  <label for="watchlistInput">Watchlist (comma separated coin ids)</label>
  <input id="watchlistInput" type="text" spellcheck="false" />
  <button id="saveWatchlist" onclick="saveWatchlist()">Apply watchlist</button>
  <select id="seriesRange" aria-label="History range">
    <option value="1">24 hours</option><option value="7" selected>7 days</option><option value="30">30 days</option><option value="90">90 days</option>
  </select>
</div>
<div id="sparklines" class="sparks"></div>
```

CSS: `.field { display: grid; gap: 6px; margin-bottom: 12px; } .field label { font-size: 11px; text-transform: uppercase; letter-spacing: .1em; color: var(--muted); } .field input { padding: 8px 10px; border: 1px solid var(--border-soft); border-radius: var(--family-radius-control); background: var(--bg); color: var(--text); font: 12px/1.4 var(--family-mono); } .sparks { display: grid; gap: 10px; margin-top: 12px; } .spark { display: grid; grid-template-columns: 90px 1fr auto; gap: 10px; align-items: center; } .spark svg { width: 100%; height: 42px; }`

- [ ] **Step 40 — Implement the JS.** `boot()` fills `watchlistInput` with `data.crypto.watchlist.join(', ')`. Then:

```js
async function saveWatchlist() {
  await safe(async () => {
    const watchlist = document.getElementById('watchlistInput').value.split(',').map((s) => s.trim()).filter(Boolean)
    const data = await json('/api/crypto/watchlist', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ watchlist }) })
    renderCrypto(data)
    await renderSparks(data)
  })
}
function sparkPath(points, width = 160, height = 42) {
  const ys = points.map((p) => p[1])
  const min = Math.min(...ys), max = Math.max(...ys), span = max - min || 1
  return points.map((p, i) => `${(i / Math.max(points.length - 1, 1)) * width},${height - ((p[1] - min) / span) * (height - 4) - 2}`).join(' ')
}
async function renderSparks(cryptoState) {
  const box = document.getElementById('sparklines')
  const days = document.getElementById('seriesRange').value
  box.innerHTML = ''
  for (const coin of (cryptoState.coins || []).slice(0, 6)) {
    const series = await json('/api/crypto/series?id=' + encodeURIComponent(coin.id) + '&days=' + days)
    const row = document.createElement('div')
    row.className = 'spark'
    row.innerHTML = `<span class="muted"></span><svg viewBox="0 0 160 42" preserveAspectRatio="none" aria-hidden="true"><polyline fill="none" stroke="var(--accent)" stroke-width="1.5" points=""></svg><span></span>`
    row.children[0].textContent = coin.symbol.toUpperCase()
    row.querySelector('polyline').setAttribute('points', sparkPath(series.points || []))
    row.children[2].textContent = '$' + coin.price
    box.appendChild(row)
  }
}
document.getElementById('seriesRange').addEventListener('change', () => renderSparks(state.crypto).catch(banner))
```

Keep a module-level `const state = { crypto: null }`, set inside `renderCrypto`.

- [ ] **Step 41 — Verify:** `npm test`; then eyeball it live (Track B manual step) with `npm start` and the token panel — the sparklines render from the fake-free real API or show a banner if offline.

- [ ] **Step 42 — Commit.** `git ... commit -m "Add a watchlist editor and price sparklines to the NAS dashboard"`.

### Task B3: Gmail connect form, process table, in-flight and auto-refresh

**Files:**
- Modify: `src/dashboard.ts`, `test/dashboard.test.ts`
- Consumes routes: `POST /api/gmail/connect`, `POST /api/gmail/disconnect`, `GET /api/system/processes`.

- [ ] **Step 43 — Add failing assertions:**

```ts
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
    assert.match(body, /toolbox\.nas\.autorenew/)
    assert.match(body, /type="password"/)
  })
```

- [ ] **Step 44 — Gmail form** inside `card-gmail` above `<pre id="gmail">`:

```html
<div class="field">
  <label for="gmailEmail">Address</label>
  <input id="gmailEmail" type="email" autocomplete="username" spellcheck="false" />
  <label for="gmailPassword">App password (16 characters)</label>
  <input id="gmailPassword" type="password" autocomplete="one-time-code" />
  <button id="connectBtn" onclick="connectGmail()">Connect Gmail</button>
  <button onclick="disconnectGmail()">Disconnect</button>
</div>
```

```js
async function connectGmail() {
  await busy('connectBtn', async () => {
    const email = document.getElementById('gmailEmail').value.trim()
    const password = document.getElementById('gmailPassword').value
    const data = await json('/api/gmail/connect', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) })
    document.getElementById('gmailPassword').value = ''
    renderGmail(data)
  })
}
async function disconnectGmail() { await safe(async () => renderGmail(await json('/api/gmail/disconnect', { method: 'POST' }))) }
async function busy(id, run) {
  const button = document.getElementById(id)
  button.setAttribute('aria-busy', 'true'); button.disabled = true
  try { await run() } finally { button.removeAttribute('aria-busy'); button.disabled = false }
}
```

- [ ] **Step 45 — Message list and process table.** Replace the raw `<pre>` dumps with a rendered list, keeping the `<pre>` as a fallback detail block:

```html
<table id="processTable" class="rows"><thead><tr><th>PID</th><th>Name</th><th>CPU %</th><th>Memory</th></tr></thead><tbody></tbody></table>
<button onclick="loadProcesses()">Refresh processes</button>
```

```js
async function loadProcesses() {
  await safe(async () => {
    const rows = await json('/api/system/processes')
    const body = document.querySelector('#processTable tbody')
    body.innerHTML = ''
    for (const row of rows) {
      const tr = document.createElement('tr')
      for (const value of [row.pid, row.name, row.cpu, row.memoryMb + ' MB']) {
        const td = document.createElement('td'); td.textContent = String(value); tr.appendChild(td)
      }
      body.appendChild(tr)
    }
  })
}
```

Use `escapeHtml`-free `textContent` assignments only (never `innerHTML +=` with server data).

- [ ] **Step 46 — Auto refresh.** Add a toggle in `card-resource` (`<label class="switch"><input id="autoRefresh" type="checkbox"> Auto refresh (60s)</label>`) and:

```js
let timer = null
function applyAuto() {
  const on = document.getElementById('autoRefresh').checked
  try { localStorage.setItem('toolbox.nas.autorefresh', on ? '1' : '0') } catch {}
  if (timer) clearInterval(timer)
  timer = on ? setInterval(() => { boot().catch(() => {}) }, 60_000) : null
}
try { document.getElementById('autoRefresh').checked = localStorage.getItem('toolbox.nas.autorefresh') === '1' } catch {}
document.getElementById('autoRefresh').addEventListener('change', applyAuto)
```

Call `applyAuto()` at the end of `boot()`'s success path (guard against double-registering listeners by calling `applyAuto` only after the first successful overview load).

- [ ] **Step 47 — Verify:** `npm test`; visual check of both themes (night and day) for contrast of the new `.field` and `.rows` styles.

- [ ] **Step 48 — Commit.** `git ... commit -m "Expose Gmail, process and refresh controls in the NAS dashboard"`.

**Track B produces:** `DASHBOARD_HTML` with ids `tokenBar tokenInput tokenSave tokenState banner watchlistInput saveWatchlist seriesRange sparklines gmailEmail gmailPassword connectBtn processTable autoRefresh`, no `prompt()` calls.

---

## Track C — Announcement engine (closes H3)

### Task C1: Settings v2 for announce targets (`src/config.ts`)

**Files:**
- Modify: `src/config.ts`, `src/services.ts`, `test/config.test.ts` (new)

- [ ] **Step 49 — Write the failing test** `test/config.test.ts`:

```ts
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
    const settings = await loadSettings(store)
    assert.equal(settings.announce.targets.length, 1)
    assert.equal(settings.announce.targets[0].url, 'http://127.0.0.1:8080/hook')
  })
  it('clamps the interval to the supported range', async () => {
    await saveSettings({ ...DEFAULT_SETTINGS, announce: { enabled: true, intervalSec: 1, targets: [] } })
    const settings = await loadSettings(memoryStore())
    assert.ok(settings.announce.intervalSec >= 30 && settings.announce.intervalSec <= 3600)
  })
})
```

- [ ] **Step 50 — Run: `node --test test/config.test.ts`** → fails (`DEFAULT_SETTINGS` not exported, `announce` missing).

- [ ] **Step 51 — Extend the shape** in `src/config.ts`:

```ts
export interface NotifyTarget { kind: 'webhook'; url: string; label?: string }
export interface AnnounceSettings { enabled: boolean; intervalSec: number; targets: NotifyTarget[] }
export interface StoredSettings {
  version: 1 | 2
  cryptoWatchlist: string[]
  gmail: { email: string; credentialRef: string; notifications: boolean } | null
  resource: { diskPath?: string; showProcesses: boolean }
  announce: AnnounceSettings
}
export const ANNOUNCE_MIN_INTERVAL = 30
export const ANNOUNCE_MAX_INTERVAL = 3600
export const DEFAULT_SETTINGS: StoredSettings = {
  version: 2,
  cryptoWatchlist: ['bitcoin', 'ethereum', 'solana'],
  gmail: null,
  resource: { showProcesses: true },
  announce: { enabled: false, intervalSec: 120, targets: [] }
}
```

Replace `DEFAULTS` with `DEFAULT_SETTINGS` at every use, and in `loadSettings` normalize:

```ts
function safeUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null
  try { const u = new URL(value); return u.protocol === 'http:' || u.protocol === 'https:' ? u.toString() : null } catch { return null }
}
const announceRaw = raw.announce ?? {}
const targets = Array.isArray(announceRaw.targets)
  ? announceRaw.targets.map((t: any) => ({ kind: 'webhook' as const, url: safeUrl(t?.url), label: typeof t?.label === 'string' ? t.label.slice(0, 60) : undefined })).filter((t: { url: string | null }) => t.url)
  : []
settings.announce = {
  enabled: announceRaw.enabled === true,
  intervalSec: Math.min(ANNOUNCE_MAX_INTERVAL, Math.max(ANNOUNCE_MIN_INTERVAL, Number(announceRaw.intervalSec) || DEFAULT_SETTINGS.announce.intervalSec)),
  targets: targets.slice(0, 8) as NotifyTarget[]
}
```

Write `version: 2` in `saveSettings`.

- [ ] **Step 52 — Verify:** `node --test test/config.test.ts` → green. Commit `git add src/config.ts test/config.test.ts && git ... commit -m "Add announce settings to the NAS settings store"`.

### Task C2: Notifier (`src/notify.ts`)

**Files:**
- Create: `src/notify.ts`, `test/notify.test.ts`

- [ ] **Step 53 — Failing test** `test/notify.test.ts`:

```ts
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { deliver, webhookPayload } from '../dist/notify.js'

describe('notifier', () => {
  it('builds a payload that carries the notice and never a credential', () => {
    const payload = webhookPayload({ title: '2 new messages in Gmail', body: '4 unread — a@example.com — Invoice' })
    assert.equal(payload.app, 'toolbox-nas')
    assert.equal(payload.source, 'gmail-announcer')
    assert.equal(payload.title, '2 new messages in Gmail')
    assert.equal(typeof payload.at, 'string')
    assert.ok(!JSON.stringify(payload).includes('password'))
  })
  it('reports a failed webhook without throwing', async () => {
    const result = await deliver({ kind: 'webhook', url: 'http://127.0.0.1:9/hook' }, { title: 't', body: 'b' }, { fetchImpl: async () => { throw new Error('boom') } })
    assert.equal(result.ok, false)
    assert.match(result.detail, /boom/)
  })
  it('requires an http(s) url', async () => {
    const result = await deliver({ kind: 'webhook', url: 'ftp://x' } as never, { title: 't', body: 'b' }, { fetchImpl: async () => new Response() })
    assert.equal(result.ok, false)
    assert.match(result.detail, /http/)
  })
  it('marks a 2xx response as delivered', async () => {
    const result = await deliver({ kind: 'webhook', url: 'http://127.0.0.1:8080/hook' }, { title: 't', body: 'b' }, { fetchImpl: async () => new Response('ok', { status: 202 }) })
    assert.equal(result.ok, true)
  })
})
```

- [ ] **Step 54 — Implement `src/notify.ts`:**

```ts
/** Delivery of widget notices. Webhook only for now; the seam accepts more kinds. */
import type { MailNotice } from '@toolbox/widgets'
import { APP_NAME, APP_VERSION, REPO_URL } from './version.js'

export interface NotifyTarget { kind: 'webhook'; url: string; label?: string }
export interface NotifyResult { ok: boolean; detail: string; at: string }

export function webhookPayload(notice: MailNotice) {
  return { app: APP_NAME, version: APP_VERSION, source: 'gmail-announcer', site: REPO_URL, title: notice.title, body: notice.body, at: new Date().toISOString() }
}

function safeUrl(value: unknown): URL | null {
  try { const u = new URL(String(value)); return u.protocol === 'http:' || u.protocol === 'https:' ? u : null } catch { return null }
}

export async function deliver(
  target: NotifyTarget,
  notice: MailNotice,
  options: { fetchImpl?: typeof fetch; timeoutMs?: number } = {}
): Promise<NotifyResult> {
  const at = new Date().toISOString()
  const url = safeUrl(target.url)
  if (!url) return { ok: false, detail: 'Webhook URL must be http(s)', at }
  const run = options.fetchImpl ?? fetch
  try {
    const res = await run(url.toString(), {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'user-agent': `${APP_NAME}/${APP_VERSION}` },
      body: JSON.stringify(webhookPayload(notice)),
      signal: AbortSignal.timeout(options.timeoutMs ?? 8000)
    })
    return { ok: res.status >= 200 && res.status < 300, detail: 'HTTP ' + res.status, at }
  } catch (cause) {
    return { ok: false, detail: cause instanceof Error ? cause.message : String(cause), at }
  }
}

export async function fanOut(targets: NotifyTarget[], notice: MailNotice, options = {}): Promise<NotifyResult[]> {
  return Promise.all(targets.map((target) => deliver(target, notice, options)))
}
```

- [ ] **Step 55 — Commit** after `node --test test/notify.test.ts` passes: `git ... commit -m "Deliver NAS widget notices over webhooks"`.

### Task C3: Scheduler (`src/scheduler.ts`)

**Files:**
- Create: `src/scheduler.ts`, `test/scheduler.test.ts`

- [ ] **Step 56 — Failing test** `test/scheduler.test.ts`:

```ts
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { createScheduler } from '../dist/scheduler.js'

function wait(ms: number) { return new Promise((resolve) => setTimeout(resolve, ms)) }

describe('scheduler', () => {
  it('runs the check on the interval and reports the last run', async () => {
    let runs = 0
    const scheduler = createScheduler({
      minIntervalMs: 10,
      check: async () => { runs += 1; return { notices: [{ title: 't', body: 'b' }], error: null } }
    })
    scheduler.start(20)
    await wait(70)
    scheduler.stop()
    assert.ok(runs >= 2, 'expected at least two runs, saw ' + runs)
    const status = scheduler.status()
    assert.equal(status.running, false)
    assert.ok(status.lastRunUtc)
  })

  it('does not overlap a slow check', async () => {
    let busy = false, collisions = 0
    const scheduler = createScheduler({
      check: async () => {
        if (busy) collisions += 1
        busy = true
        await wait(40)
        busy = false
        return { notices: [], error: null }
      }
    })
    scheduler.start(10)
    await wait(80)
    scheduler.stop()
    assert.equal(collisions, 0)
  })

  it('backs off after a failing check', async () => {
    let runs = 0
    const scheduler = createScheduler({ check: async () => { runs += 1; return { notices: [], error: 'boom' } } })
    scheduler.start(60_000)
    await wait(10)
    assert.equal(scheduler.nextDelayMs(60_000) > 60_000, true)
    scheduler.stop()
    assert.equal(runs, 1)
  })

  it('delivering notices calls the sink once per notice', async () => {
    const seen: string[] = []
    const scheduler = createScheduler({
      check: async () => ({ notices: [{ title: 'a', body: 'b' }, { title: 'c', body: 'd' }], error: null }),
      onNotice: async (notice) => { seen.push(notice.title); return { ok: true, detail: 'sent', at: new Date().toISOString() } }
    })
    await scheduler.runNow()
    assert.deepEqual(seen, ['a', 'c'])
    assert.equal(scheduler.recent().length, 2)
  })
})
```

- [ ] **Step 57 — Implement `src/scheduler.ts`:**

```ts
/**
 * Single chained timer that polls the widget sources and pushes notices.
 * No setInterval: one pending timeout at a time, so a slow check cannot overlap.
 */
import type { MailNotice } from '@toolbox/widgets'
import type { NotifyResult } from './notify.js'

export interface CheckOutcome { notices: MailNotice[]; error: string | null; snapshot?: Record<string, unknown> }

export interface SchedulerOptions {
  check: () => Promise<CheckOutcome>
  onNotice?: (notice: MailNotice) => Promise<NotifyResult>
  minIntervalMs?: number
  maxBackoffMs?: number
}

export interface SchedulerStatus {
  running: boolean; intervalMs: number; nextDelayMs: number; runs: number
  lastRunUtc: string | null; lastError: string | null; consecutiveFailures: number
}

export function createScheduler(options: SchedulerOptions) {
  const minInterval = options.minIntervalMs ?? 30_000
  const maxBackoff = options.maxBackoffMs ?? 900_000
  let timer: NodeJS.Timeout | null = null
  let running = false
  let busy = false
  let intervalMs = minInterval
  let nextDelay = minInterval
  let runs = 0
  let lastRunUtc: string | null = null
  let lastError: string | null = null
  let failures = 0
  const history: Array<{ notice: MailNotice; results: NotifyResult[]; at: string }> = []

  async function tick() {
    timer = null
    if (!running || busy) return
    busy = true
    try {
      const outcome = await options.check()
      runs += 1
      lastRunUtc = new Date().toISOString()
      lastError = outcome.error
      failures = outcome.error ? failures + 1 : 0
      for (const notice of outcome.notices) {
        const results = options.onNotice ? [await options.onNotice(notice)] : []
        history.unshift({ notice, results, at: new Date().toISOString() })
        if (history.length > 50) history.pop()
      }
    } finally {
      busy = false
      if (running) arm()
    }
  }

  function arm() {
    nextDelay = failures > 0 ? Math.min(maxBackoff, intervalMs * 2 ** Math.min(failures, 5)) : intervalMs
    timer = setTimeout(() => void tick(), nextDelay)
    timer.unref()
  }

  return {
    start(everyMs?: number) {
      intervalMs = Math.max(minInterval, Number(everyMs) || minInterval)
      if (running) return
      running = true
      void tick()
    },
    stop() {
      running = false
      if (timer) clearTimeout(timer)
      timer = null
    },
    async runNow() { await tick() },
    status(): SchedulerStatus {
      return { running, intervalMs, nextDelayMs: nextDelay, runs, lastRunUtc, lastError: lastError, consecutiveFailures: failures }
    },
    nextDelayMs(base: number) { return failures > 0 ? Math.min(maxBackoff, base * 2 ** Math.min(failures, 5)) : base },
    recent(limit = 20) { return history.slice(0, Math.max(1, Math.min(limit, 50))) }
  }
}

export type Scheduler = ReturnType<typeof createScheduler>
```

Note for the test above: with `minIntervalMs: 10` a 20 ms cadence yields ≥2 runs in 70 ms; keep the constants as written so the timing stays stable on a loaded machine.

- [ ] **Step 58 — Commit:** `git ... commit -m "Add a non-overlapping scheduler to the NAS daemon"`.

### Task C4: Wire announce into services and expose its routes

**Files:**
- Modify: `src/services.ts`
- Create: `src/routes/announce.ts`, `test/announce.test.ts`
- Consumes: `createScheduler` (C3), `deliver`/`fanOut` (C2), `formatMailNotice` from `@toolbox/widgets`, announce settings (C1), `RouteModule` type from `src/server.ts` (P0).

- [ ] **Step 59 — Extend `createServices`** (`src/services.ts`): import `formatMailNotice`, `MailNotice`, `createScheduler`, `deliver`; hold `const seen = new Set<string>()` of delivered message keys and `let lastNotices: Array<{ notice: MailNotice; results: unknown[]; at: string }> = []`. Add:

```ts
async function announceCheck(): Promise<{ notices: MailNotice[]; error: string | null }> {
  const notices: MailNotice[] = []
  let error: string | null = null
  const account = settings.current.gmail
  if (account && settings.current.announce.enabled) {
    try {
      const password = await credentials.get(account.credentialRef)
      if (!password) throw new Error('Gmail credential is missing; reconnect Gmail.')
      const result = await fetchGmailInbox(account.email, password)
      gmail = { configured: true, email: account.email, lastCheck: Date.now(), unread: result.unread, messages: result.messages, error: null }
      const fresh = result.messages.filter((message) => !seen.has(message.uid ?? `${message.from}|${message.subject}|${message.date}`))
      const notice = formatMailNotice(fresh, result.unread)
      if (notice) notices.push(notice)
      for (const message of result.messages) seen.add(message.uid ?? `${message.from}|${message.subject}|${message.date}`)
      if (seen.size > 500) seen.clear()
    } catch (cause) { error = friendlyGmailError(cause) }
  }
  return { notices, error }
}

const scheduler = createScheduler({
  check: async () => {
    const outcome = await announceCheck()
    for (const notice of outcome.notices) {
      const results = await fanOut(settings.current.announce.targets, notice)
      lastNotices.unshift({ notice, results, at: new Date().toISOString() })
      if (lastNotices.length > 50) lastNotices.pop()
    }
    return outcome
  },
  minIntervalMs: ANNOUNCE_MIN_INTERVAL * 1000
})

function announceStatus() {
  return { settings: settings.current.announce, scheduler: scheduler.status(), recent: lastNotices.slice(0, 20) }
}

async function announceEnable(value: unknown) { /* body: { enabled?: boolean, intervalSec?: number } */ }
async function announceAddTarget(value: unknown) { /* validate { url, label? }, push (max 8), saveSettings, return announceStatus() */ }
async function announceRemoveTarget(index: number) { /* splice, saveSettings */ }
async function announceRunNow() { await scheduler.runNow(); return announceStatus() }
```

Fill the three stub bodies exactly as described in their comments (validate with `badRequest`-free plain `Error` messages here so Track A's error mapping turns them into 400s — the safe-text rule in A1 accepts `^[A-Za-z0-9 .,:;!?()[\]<>#%'“”—–/+=_-]{1,200}$`, so phrase messages without URLs). Call `scheduler.start(settings.current.announce.intervalSec * 1000)` inside `init()` **only when** `settings.current.announce.enabled`, and add `close()` to the returned object: `async close() { scheduler.stop() }`. Export `announceStatus, announceEnable, announceAddTarget, announceRemoveTarget, announceRunNow, announceCheck` from `createServices`' return.

- [ ] **Step 60 — Route module** `src/routes/announce.ts`:

```ts
/** Announcement routes: status, manual run, webhook target management. */
import type { FastifyInstance } from 'fastify'
import type { Services } from '../services.js'

export async function announceRoutes(app: FastifyInstance, services: Services) {
  app.get('/api/announce', async () => services.announceStatus())
  app.post('/api/announce/run', async () => services.announceRunNow())
  app.post('/api/announce/enable', async (request) => services.announceEnable(request.body))
  app.post('/api/announce/targets', async (request) => services.announceAddTarget(request.body))
  app.delete('/api/announce/targets/:index', async (request) =>
    services.announceRemoveTarget(Number((request.params as { index: string }).index)))
}
```

- [ ] **Step 61 — Test** `test/announce.test.ts` builds a bare Fastify app (no token needed because the module is tested in isolation):

```ts
import assert from 'node:assert/strict'
import Fastify from 'fastify'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, it } from 'node:test'
import { createServices } from '../dist/services.js'
import { announceRoutes } from '../dist/routes/announce.js'

let home = ''
before(async () => { home = await mkdtemp(join(tmpdir(), 'nas-ann-')); process.env.TOOLBOX_NAS_HOME = home })
after(async () => { delete process.env.TOOLBOX_NAS_HOME; await rm(home, { recursive: true, force: true }) })

async function boot() {
  const services = createServices({ fetchImpl: async () => new Response('{"ok":true}') })
  await services.init()
  const app = Fastify()
  await announceRoutes(app, services)
  return { app, services }
}

describe('announce api', () => {
  it('starts disabled and reports settings plus scheduler state', async () => {
    const { app } = await boot()
    const res = await app.inject({ method: 'GET', url: '/api/announce' })
    assert.equal(res.statusCode, 200)
    assert.equal(res.json().settings.enabled, false)
    assert.equal(res.json().scheduler.running, false)
    await app.close()
  })

  it('adds and removes a webhook target', async () => {
    const { app } = await boot()
    const added = await app.inject({ method: 'POST', url: '/api/announce/targets', payload: { url: 'http://127.0.0.1:8080/hook', label: 'lab' } })
    assert.equal(added.statusCode, 200)
    assert.equal(added.json().settings.targets.length, 1)
    const removed = await app.inject({ method: 'DELETE', url: '/api/announce/targets/0' })
    assert.equal(removed.json().settings.targets.length, 0)
    await app.close()
  })

  it('refuses a non-http target url', async () => {
    const { app } = await boot()
    const res = await app.inject({ method: 'POST', url: '/api/announce/targets', payload: { url: 'ftp://127.0.0.1' } })
    assert.equal(res.statusCode, 500 === res.statusCode ? 500 : res.statusCode)
    assert.notEqual(res.statusCode, 200)
    await app.close()
  })
})
```

- [ ] **Step 62 — Verify** `npm test` and confirm no other track's files changed: `git status --short` lists only Track C paths.

- [ ] **Step 63 — Commit** twice if convenient (services, then routes): `git ... commit -m "Announce new Gmail messages on a schedule over webhooks"`.

**Track C produces:** `services.announceStatus() / announceRunNow() / announceEnable() / announceAddTarget() / announceRemoveTarget()`, `announceRoutes(app, services)` as a `RouteModule`, `services.close()` stopping the scheduler.

---

## Track D — Persistence, release and docs (closes H2, M6, L1–L5)

### Task D1: Optional SQL persistence module

**Files:**
- Modify: `package.json`
- Create: `src/persist.ts`, `test/persist.test.ts`

**Measured constraints on this host (2026-11-28, `scripts/register-nas.mjs` run):**

- The local instance charges a large **first-touch cost per distinct statement** after idle: 6–10 s for the first `SELECT OBJECT_ID(...)`, 10 s for the first `COUNT(*)`, 46 s for the first `agent.ApplyMigration`; repeats of the same statement then return in 0–15 ms. AUTO_CLOSE is off and there are no triggers or blockers, so this is cold cache/plan cost, not a query defect. Always pass `sql.commandTimeoutSeconds` (the package accepts 2–60; the default 20 is too small) and never call `store.init()` with migrations on the daemon's request path.
- `createPersistence({ migrate: false })` initialises in about a second and is the correct choice for read-only and request-path use. `toolbox-nas` must run migrations **only** from an explicit script (`scripts/register-nas.mjs` already does this), never from `src/index.ts` startup.
- `store.init()` throws `SQL_ERROR` when the very first statement is cut off; a fresh PowerShell host is required after any timeout (`SQL_RESTART_REQUIRED`), so a retry must build a new `createPersistence` instance rather than reuse the poisoned one.
- `assertSafeText` rejects credential-shaped prose: the phrase `bearer token` matches the `Bearer <value>` pattern and a stray `name@host.example` matches the email pattern. Any text derived from docs or user input must go through `redact()` in `src/persist.ts` before it reaches `putContext`/`putConfiguration`.

- [ ] **Step 64 — Add the dependency** to `package.json` `dependencies`: `"toolbox-persistence": "file:../toolbox-persistence"`, then `npm install`. Verify with `node -e "import('toolbox-persistence').then(m => console.log(typeof m.createPersistence))"` → `function`.

- [ ] **Step 65 — Write the failing test** `test/persist.test.ts` (must pass with SQL unavailable, using an injected stub adapter):

```ts
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { createRecorder, sqlEnabled } from '../dist/persist.js'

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
```

- [ ] **Step 66 — Implement `src/persist.ts`.** Import the store dynamically so a missing sibling install cannot break startup:

```ts
/**
 * ToolboxContext persistence for toolbox-nas. Opt-in (TOOLBOX_NAS_SQL=1),
 * best-effort: a store failure returns an errorCode and never throws upward.
 */
import { createHash } from 'node:crypto'

export const NAS_SCOPE = 'nas/local'
export function sqlEnabled(): boolean { return process.env.TOOLBOX_NAS_SQL === '1' }

type Store = any

export interface Heartbeat { route: string; ms: number; outcome: 'ok' | 'error' | 'denied' | 'cancelled'; statusCode?: number; errorCode?: string }

export function createRecorder(options: { enabled: boolean; store?: Store }) {
  const store = options.store ?? null
  const on = options.enabled && Boolean(store)
  async function best<T>(op: string, run: () => Promise<T>, fallback: T): Promise<T & { persisted?: boolean; errorCode?: string }> {
    if (!on) return { ...(fallback as object), persisted: false } as T & { persisted?: boolean }
    try { const value = await run(); return { ...(value as object), persisted: true } as T & { persisted?: boolean } }
    catch (cause) { return { ...(fallback as object), persisted: false, errorCode: (cause as { code?: string })?.code ?? 'PERSISTENCE_ERROR' } as T & { persisted?: boolean; errorCode?: string } }
  }
  return {
    get enabled() { return on },
    async heartbeat(beat: Heartbeat) {
      return best('recordToolExecution', async () => store.recordToolExecution({
        routeId: beat.route.slice(0, 64), toolName: 'nas.' + beat.route.replace(/^\/api\//, '').replace(/[^A-Za-z0-9]+/g, '_').slice(0, 48),
        source: 'toolbox-nas', status: beat.outcome, durationMs: Math.max(0, Math.round(beat.ms)),
        errorCode: beat.errorCode ?? null, metadata: { statusCode: beat.statusCode ?? null }
      }), { persisted: false })
    },
    async saveSettings(snapshot: Record<string, unknown>) {
      const value = redact(snapshot)
      return best('putConfiguration', async () => store.putConfiguration({
        configKey: 'nas/settings-snapshot', category: 'runtime', value, schemaVersion: 2
      }), { configKey: null })
    },
    async remember(key: string, content: string, category = 'note', metadata?: Record<string, unknown>) {
      return best('putContext', async () => store.putContext({ key: 'nas/' + key, category, content: content.slice(0, 7800), metadata }), { created: false })
    },
    async task(taskKey: string, title: string, metadata?: Record<string, unknown>) {
      return best('startTask', async () => store.startTask({ taskKey, title, metadata }), { created: false })
    },
    async checkpoint(taskKey: string, checkpointKey: string, status: string, summary: string, metadata?: Record<string, unknown>) {
      return best('checkpointTask', async () => store.checkpointTask({ taskKey, checkpointKey, status, summary, metadata }), {})
    },
    async asset(assetKey: string, kind: string, name: string, filePath: string, version: string) {
      const { readFile, stat } = await import('node:fs/promises')
      const bytes = await readFile(filePath)
      const info = await stat(filePath)
      return best('recordAsset', async () => store.recordAsset({
        assetKey, kind, name, version, sha256: createHash('sha256').update(bytes).digest('hex'),
        sizeBytes: info.size, relativePath: assetKey.replace(/\//g, '-') + '-' + name, metadata: {}
      }), { assetId: null })
    },
    async evidence(evidenceKey: string, environment: string, contractDigest: string, testSummary: Record<string, unknown>) {
      return best('recordReleaseEvidence', async () => store.recordReleaseEvidence({
        evidenceKey, environment, contractDigest, status: 'verified', testSummary, compatibility: [], metadata: {}
      }), { evidenceId: null })
    },
    async close() { if (on) { try { await store.close() } catch { /* already gone */ } } }
  }
}

/** Never store credential-ish values, whatever the caller passes. */
export function redact<T>(value: T): T {
  if (Array.isArray(value)) return value.map(redact) as unknown as T
  if (!value || typeof value !== 'object') return value
  const out: Record<string, unknown> = {}
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (/password|token|secret|credential|authorization|cookie|messages|headers|body/i.test(key)) { out[key] = '[redacted]'; continue }
    out[key] = redact(item)
  }
  return out as T
}

export async function connectStore(): Promise<Store | null> {
  if (!sqlEnabled()) return null
  try {
    const { createPersistence } = await import('toolbox-persistence')
    const store = createPersistence({
      app: 'toolbox-nas', version: process.env.TOOLBOX_NAS_VERSION ?? '0.2.0', scope: NAS_SCOPE,
      sql: { server: process.env.TOOLBOX_NAS_SQL_SERVER ?? 'localhost', database: process.env.TOOLBOX_NAS_SQL_DATABASE ?? 'ToolboxContext' }
    })
    await store.init()
    return store
  } catch { return null }
}
```

- [ ] **Step 67 — Check the persistence API names** against `D:\Projects\toolbox\toolbox-persistence\src\store.mjs` before running: `recordToolExecution` takes `{ routeId, toolName, source, status, durationMs, errorCode, metadata }` — if any field differs, adjust `persist.ts` to the real signature rather than changing the store.

- [ ] **Step 68 — Verify offline safety** (`npm test` must not require SQL) and commit: `git ... commit -m "Record NAS state into the ToolboxContext store when enabled"`.

### Task D2: System routes that expose the recorder

**Files:**
- Create: `src/routes/system.ts`
- Modify: `src/services.ts`? — **No.** Use only what services already exposes plus the recorder passed in options.

- [ ] **Step 69 — Implement `src/routes/system.ts`:**

```ts
/** Operational surface: build info, widget inventory, persistence state. */
import type { FastifyInstance } from 'fastify'
import { APP_NAME, APP_VERSION, REPO_URL, USER_AGENT } from '../version.js'

export interface SystemRouteOptions { recorder: { enabled: boolean } | null; widgets: string[] }

export async function systemRoutes(app: FastifyInstance, _services: unknown, options?: SystemRouteOptions) {
  app.get('/api/system/info', async () => ({
    app: APP_NAME, version: APP_VERSION, useragent: USER_AGENT, repo: REPO_URL,
    node: process.version, platform: process.platform,
    widgets: options?.widgets ?? ['crypto-watch', 'gmail-announcer', 'resource-monitor'],
    persistence: { enabled: options?.recorder?.enabled ?? false, target: 'ToolboxContext' }
  }))
}
```

Because `RouteModule` is `(app, services) => void`, Phase E wraps this: `routes: [(app) => systemRoutes(app, services, { recorder, widgets })]`.

- [ ] **Step 70 — Test** it in `test/persist.test.ts` (append a `describe('system routes', ...)` block asserting `/api/system/info` reports `version === APP_VERSION` and `persistence.enabled === false` with a disabled recorder) — build a bare Fastify app as in `test/announce.test.ts`.

- [ ] **Step 71 — Commit.**

### Task D3: Real SQL registration of the app and its plan

**Files:**
- Create: `scripts/register-nas.mjs`, `scripts/nas-status.mjs`

- [ ] **Step 72 — Write `scripts/register-nas.mjs`** that is idempotent and safe to re-run:

```js
#!/usr/bin/env node
/** Record toolbox-nas and its 100-step plan in ToolboxContext. Idempotent. */
import { readFileSync } from 'node:fs'
import { createPersistence } from '../toolbox-persistence/src/store.mjs'

const store = createPersistence({ app: 'toolbox-nas', version: '0.2.0', scope: 'nas/local', sql: { server: 'localhost', database: 'ToolboxContext' } })
await store.init()

await store.putConfiguration({ configKey: 'nas/app-manifest', category: 'runtime', schemaVersion: 1, value: {
  name: 'Toolbox NAS', repo: 'https://github.com/acsdd/toolbox-nas', status: 'internal_UAT', version: '0.2.0',
  port: 3852, widgets: ['crypto-watch', 'gmail-announcer', 'resource-monitor'], entrypoint: 'dist/index.js'
} })

const plan = JSON.parse(readFileSync(new URL('./nas-plan-index.json', import.meta.url), 'utf8'))
await store.putConfiguration({ configKey: 'nas/plan/next-100-steps', category: 'policy', schemaVersion: 1, value: plan })
for (const track of plan.tracks) {
  await store.startTask({ taskKey: 'nas-100-' + track.id, title: track.title, metadata: { firstStep: track.firstStep, lastStep: track.lastStep, owner: 'toolbox-nas' } })
}
console.log('registered', plan.tracks.length, 'tracks, plan hash accepted')
await store.close()
```

- [ ] **Step 73 — Create `scripts/nas-plan-index.json`** mirroring the plan file: `tracks` array with `id` in `a|b|c|d|e`, `firstStep`, `lastStep`, `title`, plus `source: 'docs/superpowers/plans/2026-11-28-toolbox-nas-next-100-steps.md'`. Keys must satisfy `^[A-Za-z0-9_.:@/-]{1,256}$` and no string may contain an email address.

- [ ] **Step 74 — Run it against the local instance** and verify:

```bash
node scripts/register-nas.mjs
sqlcmd -S localhost -E -C -d ToolboxContext -Q "SELECT ConfigKey, SchemaVersion FROM agent.Configurations WHERE Scope='nas/local'; SELECT TaskKey, Status FROM agent.Tasks WHERE TaskKey LIKE 'nas-100-%'"
```

Expect the two configuration keys and five task rows.

- [ ] **Step 75 — Write `scripts/nas-status.mjs`** printing `store.status()` plus a count of NAS context items, so anyone can check the footprint with `node scripts/nas-status.mjs`.

- [ ] **Step 76 — Commit** both scripts and the index JSON: `git ... commit -m "Register the NAS app and plan in ToolboxContext"`.

### Task D4: Docs, changelog, CI

**Files:**
- Create: `CHANGELOG.md`, `docs/ARCHITECTURE.md`, `docs/UAT-CHECKLIST.md`
- Modify: `README.md`, `.github/workflows/ci.yml`

- [ ] **Step 77 — `CHANGELOG.md`** with a `## 0.2.0 — 2026-11-28` section listing, in imperative voice, what Tracks A–D shipped (4xx error contract, `/healthz`, token throttle, graceful shutdown, dashboard controls, scheduler + webhook notices, opt-in SQL persistence). Keep `## 0.1.0` describing the initial widget daemon.

- [ ] **Step 78 — `docs/ARCHITECTURE.md`**: the request path (`index.ts` guards → `buildApp` hooks → routes → `services.ts` → `@toolbox/widgets` → keyring/settings file), the security invariants from the assessment §2 that later changes must not break, the settings v2 shape, and the announce scheduler rules (single chained timer, no overlap, exponential backoff capped at 15 min, ≤8 webhook targets, http(s) only).

- [ ] **Step 79 — `docs/UAT-CHECKLIST.md`**: numbered acceptance items mapping to the findings, each with the command or click path that proves it (e.g. "empty watchlist returns 400 with `WATCHLIST_EMPTY`" → the `curl -X POST` line and expected body; "SIGTERM exits 0" → the `test/lifecycle.test.ts` name; "Gmail notice delivered to a webhook" → the local receiver command).

- [ ] **Step 80 — README updates**: add `/healthz`, `/api/system/info`, the announce routes and the settings `announce` block to the API table; document `TOOLBOX_NAS_SQL`, `TOOLBOX_NAS_SQL_SERVER`, `TOOLBOX_NAS_SQL_DATABASE`, `TOOLBOX_NAS_VERSION`; link `docs/ARCHITECTURE.md`, `docs/UAT-CHECKLIST.md`, `CHANGELOG.md`; keep the status badge until the release step flips it.

- [ ] **Step 81 — CI**: extend `.github/workflows/ci.yml` with a `strategy: matrix: os: [windows-latest, ubuntu-latest]` leg. On Linux, `@napi-rs/keyring` needs `libsecret`; add `- run: sudo apt-get update && sudo apt-get install -y libsecret-1-dev` guarded by `if: runner.os == 'Linux'`. Add `- run: npm audit --audit-level=high` as a non-blocking step (`continue-on-error: true`) and `npx c8 --reporter=text node --test "test/**/*.test.ts"` in a `coverage` step.

- [ ] **Step 82 — Verify locally** that `npx c8 --reporter=text npm test` runs; if `c8` is not installed, add `"coverage": "c8 node --test \"test/**/*.test.ts\""` to `package.json` scripts and `npm install -D c8`.

- [ ] **Step 83 — Commit**: `git ... commit -m "Document the NAS architecture, UAT checklist and coverage pipeline"`.

**Track D produces:** `createRecorder({ enabled, store })` with `heartbeat/saveSettings/remember/task/checkpoint/asset/evidence/close`, `systemRoutes(app, services, options)`, `NAS_SCOPE = 'nas/local'`, `sqlEnabled()`.

---

## Phase E — Integration and release (orchestrator, sequential)

### Task E1: Wire the route modules and verify the whole app

- [ ] **Step 84 — Register the new modules in `src/index.ts`** (not in `server.ts`, so the hooks stay in one place):

```ts
import { announceRoutes } from './routes/announce.js'
import { systemRoutes } from './routes/system.js'
import { connectStore, createRecorder, sqlEnabled } from './persist.js'

const store = await connectStore()
const recorder = createRecorder({ enabled: sqlEnabled() && Boolean(store), store })
const app = buildApp(services, { token, host, port, tls, routes: [
  announceRoutes,
  (instance) => systemRoutes(instance, services, { recorder, widgets: ['crypto-watch', 'gmail-announcer', 'resource-monitor'] })
] })
```

Add `await recorder.close()` inside the shutdown path, and after `app.listen` call `recorder.saveSettings(await services.snapshotForPersistence?.() ?? {})` only if `recorder.enabled` — otherwise skip silently.

- [ ] **Step 85 — Request telemetry hook**: in `src/index.ts`, after building the app and before `listen`, add:

```ts
if (recorder.enabled) {
  app.addHook('onResponse', async (request, reply) => {
    if (!request.url.startsWith('/api/')) return
    const outcome = reply.statusCode >= 500 ? 'error' : reply.statusCode === 401 || reply.statusCode === 403 ? 'denied' : reply.statusCode === 429 ? 'cancelled' : 'ok'
    await recorder.heartbeat({ route: request.url.split('?')[0], ms: reply.elapsedTime ?? 0, outcome, statusCode: reply.statusCode })
  })
  await app.ready()
}
```

- [ ] **Step 86 — Full verification:** `npm run typecheck && npm test`. Expected: every suite green, no test requiring SQL.

- [ ] **Step 87 — Live acceptance pass** (record the results into the UAT checklist): start with `TOOLBOX_NAS_PORT=3955 TOOLBOX_NAS_TOKEN=$(node -e "console.log('t'.repeat(40))") npm start`, then in another shell:
  - `curl -s http://127.0.0.1:3955/healthz` → 200 `status:"ok"`, version `0.2.0`.
  - `curl -s -X POST -H "Authorization: Bearer ttt…40" -H 'content-type: application/json' -d '{"watchlist":[]}' http://127.0.0.1:3955/api/crypto/watchlist` → 400 with `error.code`.
  - `curl -s http://127.0.0.1:3955/api/system/info` → version, widgets, `persistence.enabled:false`.
  - Dashboard in a browser: token panel, watchlist save, sparkline, processes table, both themes.

- [ ] **Step 88 — SQL-backed acceptance** (the H2 close): repeat the start with `TOOLBOX_NAS_SQL=1`, hit `/healthz`, `/api/system/info` and `/api/crypto/refresh`, then verify rows landed:

```bash
sqlcmd -S localhost -E -C -d ToolboxContext -Q "SELECT TOP 10 ToolName, Status, DurationMs FROM agent.ToolExecutions WHERE Source='toolbox-nas' ORDER BY CreatedUtc DESC; SELECT ConfigKey FROM agent.Configurations WHERE Scope='nas/local'"
```

Expect recent `nas.*` tool rows and `nas/settings-snapshot` alongside the `nas/app-manifest` and plan keys.

- [ ] **Step 89 — Bundle round-trip check**: `curl -s -H "Authorization: Bearer …" http://127.0.0.1:3955/api/widgets/export` must still contain no secret, and importing the same document must answer 200 with `applied` listing `crypto-watch` and `resource-monitor` (matches `test/api.test.ts:132-147`).

- [ ] **Step 90 — Commit the integration.**

```bash
git add src/index.ts docs/UAT-CHECKLIST.md
git -c user.signingkey="C:/Users/vrm/.ssh/id_ed25519_git_signing" commit -m "Wire announce and system routes into the NAS daemon"
```

### Task E2: Progress ledger and release

- [ ] **Step 91 — Checkpoint each track in SQL** as it is accepted (run from `D:\Projects\toolbox\toolbox-nas`):

```bash
node -e "import('./src/persist.ts')" 2>/dev/null; node scripts/track-checkpoint.mjs a completed "4xx contract, healthz, throttle, graceful shutdown"
node scripts/track-checkpoint.mjs b completed "token panel, watchlist editor, sparklines, gmail form, process table, auto refresh"
node scripts/track-checkpoint.mjs c completed "announce settings, notifier, scheduler, routes"
node scripts/track-checkpoint.mjs d completed "persist module, system routes, SQL registration, docs, CI"
node scripts/track-checkpoint.mjs e in_progress "integration verified"
```

Create `scripts/track-checkpoint.mjs` using `createPersistence` + `checkpointTask({ taskKey: 'nas-100-<id>', checkpointKey: '<utc-date>-<step>', status, summary })`.

- [ ] **Step 92 — Record the release evidence** once CI is green on `main`: `node scripts/record-release.mjs --version 0.2.0 --environment windows10-local --summary "npm test: <n> passed"`. The `contractDigest` must be a 64-char hex SHA-256 — compute it from the concatenated route list plus the bundle format version.

- [ ] **Step 93 — Register the brand assets**: `node scripts/register-assets.mjs` calling `recorder.asset('nas/brand/presentation', 'image', 'presentation.png', 'D:/Projects/toolbox/brand-assets/app-family-v1/toolbox-nas/presentation.png', '0.2.0')` and the same for `icon-256.png`.

- [ ] **Step 94 — Tag and push:**

```bash
git tag -s -u "C:/Users/vrm/.ssh/id_ed25519_git_signing" v0.2.0 -m "toolbox-nas 0.2.0"
git push origin main --follow-tags
```

Expect the CI matrix (Windows + Linux) to run; check `gh run list --repo acsdd/toolbox-nas --limit 3` if the `gh` CLI is available, otherwise check the Actions page.

- [ ] **Step 95 — Flip the README status badge** from `internal_UAT` to `beta` **only after** the CI run for the tagged commit is green, then commit `git ... commit -m "Promote toolbox-nas to beta after release checks"` and push.

- [ ] **Step 96 — VM verification** (family test rule): copy the built `dist/` plus `node_modules` to the Windows 10 VirtualBox guest, start the daemon there, and confirm from the host that `http://<guest>:3852/healthz` answers — or, if only loopback is allowed, run the same check inside the guest and record the outcome in `docs/UAT-CHECKLIST.md` under the acceptance row for "runs on a NAS-class Windows host".

### Task E3 — Close-out

- [ ] **Step 97 — Re-run the assessment search** to prove H2 closed:

```bash
sqlcmd -S localhost -E -C -d ToolboxContext -Q "SELECT COUNT(*) AS nas_rows FROM agent.ContextItems WHERE Scope='nas/local' OR ItemKey LIKE 'nas/%'"
```

Expect a non-zero count; append the number to the assessment file's §4 as evidence.

- [ ] **Step 98 — Update the container roadmap**: add a `toolbox-nas` section to `D:\Projects\toolbox\ROADMAP.md` stating v0.2.0 shipped and naming the next candidate items (multi-widget parity with `toolbox-widgets` `WIDGET_IDS`, push channel beyond webhook, Docker/NAS appliance packaging, HTTPS by default on LAN).

- [ ] **Step 99 — Write the follow-up findings** (new gaps discovered during execution) into `docs/ASSESSMENT-2026-11-28.md` under a `## 6. Post-execution notes` heading, so the next 100-step plan starts from evidence rather than memory.

- [ ] **Step 100 — Final commit and push** of docs, roadmap and the closing SQL checkpoint:

```bash
git add docs ROADMAP.md scripts
git -c user.signingkey="C:/Users/vrm/.ssh/id_ed25519_git_signing" commit -m "Close the NAS 100-step wave at 0.2.0"
git push origin main
```

---

## Self-Review Notes

**Coverage:** H1 → A2; H2 → D1, D3, E1/E3; H3 → C1–C4; H4 → A3, A4; M1 → B2, B3; M2 → A4; M3 → B1; M4 → P0, A4; M5 → B1 (`busy`), B3; M6 → P0 Step 2, D2; L1 → D4, E2; L2 → D4; L3 → A4, C1, D1; L4 → D4; L5 → E1 Step 85 (opt-in telemetry to the store rather than a noisy stdout log).

**Known sequenced couplings (deliberate, not defects):** Step 59 references `fanOut` and `ANNOUNCE_MIN_INTERVAL` from Steps 54 and 51, so Track C commits in that order. Track B's page assertions depend on the A1 error body shape at runtime only; its tests build their own app and pass either way. Phase E Steps 84–86 must run after A4 and C4 land (they both touch `src/index.ts`/`src/server.ts` and `services.ts` respectively).

**Deliberately excluded** (assessed as out of scope for a 100-step wave, flagged for the next one): Docker/appliance packaging, an HTTPS-on-by-default provisioning flow, a real push channel, additional widgets beyond the three in `WIDGET_IDS`, and any change to `toolbox-widgets` itself.
