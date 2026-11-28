# Architecture

Status: 0.2.0 · Source of truth for what must not break. The findings this design
answers live in [`../ASSESSMENT-2026-11-28.md`](../ASSESSMENT-2026-11-28.md); the
acceptance items that prove them live in
[`UAT-CHECKLIST.md`](UAT-CHECKLIST.md); shipped changes live in
[`../CHANGELOG.md`](../CHANGELOG.md).

## 1. Shape of the app

```
src/index.ts      startup guards: bind host, port, token length, TLS files, signal handlers
  └─ src/server.ts    buildApp(services, { token, host, port, tls, routes, maxAuthFailures })
       ├─ onRequest hook   Host / Origin / Sec-Fetch-Site / bearer token / failure throttle
       ├─ core routes      /healthz, /, /api/overview, /api/crypto/*, /api/gmail/*,
       │                   /api/system/*, /api/widgets/*
       └─ options.routes   RouteModule[] registered as a Fastify plugin:
                            ├─ src/routes/announce.ts   announce engine
                            └─ src/routes/system.ts     build + persistence info
  └─ src/services.ts   stateful widget wrappers, settings document, scheduler owner
       ├─ src/config.ts       settings.json (0600, temp file + rename), schema v2
       ├─ src/credentials.ts  OS keyring (Windows credential manager / macOS keychain / secret-service)
       ├─ src/notify.ts       webhook delivery
       ├─ src/scheduler.ts    single chained timer, no overlap, capped backoff
       └─ @toolbox/widgets    coin market, IMAP read, resource probe, bundle format
  └─ src/persist.ts    opt-in ToolboxContext recorder (dynamic import)
  └─ src/dashboard.ts  the one served page
```

`buildApp` stays synchronous on purpose: `src/index.ts` and the tests assign its
return value directly. Route modules are therefore registered inside
`app.register(async …)` and Fastify awaits them during `ready()`, which both
`listen()` and `inject()` trigger. Anything that must exist before the plugin
scope — content-type parsers, the error handler — belongs at the top level of
`buildApp`, not in a route module.

### Request path

1. `index.ts` validates the environment. LAN binding is refused unless a specific
   host, a TLS cert/key pair and a token of at least 32 characters are all present.
2. The `onRequest` hook runs before any handler: it re-parses the `Host` header
   against the allow-list, rejects a foreign `Origin` or `Sec-Fetch-Site`, and for
   `/api/*` compares the bearer token in constant time.
3. The handler delegates to `services.ts`. Handlers do not contain policy; they map
   input to a service call and translate thrown `ApiError`s into the error body.
4. `services.ts` calls `@toolbox/widgets` for the actual work (CoinGecko, IMAP, the
   process probe) and persists its own settings document. Secrets never enter the
   settings file: the Gmail App Password lives in the OS keyring and the file keeps
   a `credentialRef`.
5. On the way out, `persist.ts` may record the request as a best-effort side effect.

## 2. Security invariants — do not break these

These held at 0.1.0 (assessment §2) and every later change must keep holding:

- **Constant-time token compare** with an explicit length guard before
  `timingSafeEqual` (`src/server.ts`). Never compare tokens with `===`.
- **DNS-rebind and origin checks** run in `onRequest`, before any handler: allowed
  `Host` set, `Origin` must equal the target origin, `Sec-Fetch-Site` must be
  `same-origin` or `none`.
- **LAN gate**: a non-loopback bind requires a specific host, TLS and a ≥32-character
  token; otherwise startup fails rather than falling back to loopback.
- **Settings file is `0600`**, written to a temp path with flag `wx` and then renamed.
- **Gmail App Password in the OS keyring only.** It never appears in settings.json,
  in a bundle export (which keeps a `credentialsRef`), in a log line or in SQL.
- **Credential writes are transactional**: `gmailConnect` rolls the settings change
  back and deletes the orphaned credential if persisting fails; `gmailDisconnect`
  restores the previous state if the save throws.
- **Token-free surface is exactly `/` and `/healthz`**, and `/healthz` discloses
  only app name, version, widget ids, uptime and whether TLS is on.
- **Every network call owns a timeout**: 15 s CoinGecko, 20 s IMAP connect/greeting/
  socket, 6 s process probe, and the webhook delivery timeout in `notify.ts`.
- **No secret or personal datum leaves the box** into logs or SQL — see §5.
- **`logger: false` is deliberate.** A request log would carry bearer tokens and
  message subjects. Diagnostics go to the ToolboxContext store instead (§4).

## 3. Settings document (v2)

`~/.toolbox-nas/settings.json`, override the directory with `TOOLBOX_NAS_HOME`.

```jsonc
{
  "version": 2,
  "cryptoWatchlist": ["bitcoin", "ethereum", "solana"],
  "gmail": { "email": "<address>", "credentialRef": "<keyring ref>", "notifications": true } | null,
  "resource": { "diskPath": "D:", "showProcesses": true },
  "announce": {
    "enabled": false,
    "intervalSec": 120,                    // clamped to 30..3600 on load
    "targets": [{ "kind": "webhook", "url": "http://127.0.0.1:8080/hook", "label": "lab" }]
  }
}
```

Loading rules that later changes must preserve:

- A v1 file loads unchanged: `announce` is filled with the defaults above, and
  `version` is written back as `2` on the next save.
- A legacy plaintext `gmail.password` is moved into the keyring first; the file is
  rewritten only after the credential stored successfully. If the credential store
  is unavailable, startup fails and the original file is left intact.
- `announce.targets` keeps at most 8 entries, `http(s)` URLs only; a non-`http(s)`
  scheme is dropped rather than normalised.
- `intervalSec` is always clamped into `ANNOUNCE_MIN_INTERVAL..ANNOUNCE_MAX_INTERVAL`
  (30..3600). `notifications` defaults to true when absent.

## 4. Scheduler rules (`src/scheduler.ts`)

- **One chained timer.** The next run is scheduled when the previous one settles, so
  a slow IMAP check can never overlap itself and there is no drift from `setInterval`.
- **Backoff on failure**: the delay is `interval * 2 ** min(consecutiveFailures, 5)`,
  capped at 15 minutes (`maxBackoffMs = 900000`), and resets to the base interval on
  the first success.
- **`start()` is a no-op while already running**; `stop()` clears the timer and marks
  `running: false` while keeping `lastRunUtc` for the dashboard and `/api/announce`.
- **The scheduler only runs when both** Gmail is configured **and**
  `settings.announce.enabled` is true, and `services.close()` stops it. The daemon
  must not hold a live timer after a `SIGTERM`.
- **Delivery is per target, in parallel** (`fanOut`), and one failing target never
  cancels the others; results land in `status.recent` (last 20 notices).

## 5. Persistence (`src/persist.ts`)

Opt-in, best-effort, and the only place the app talks to SQL Server.

- Enabled by `TOOLBOX_NAS_SQL=1` only. `connectStore()` returns `null` — silently —
  when the flag is off, the package is not installed, or the instance is unreachable.
  The daemon must start and serve with no SQL Server at all.
- `createRecorder({ enabled, store })` exposes
  `heartbeat / saveSettings / remember / task / checkpoint / asset / evidence / close`,
  plus `enabled`, `lastErrorCode`, `scope` and `describe()`. Every method resolves to
  `{ persisted: boolean, errorCode? }`. **No recorder method throws upward**, including
  when the store reports its own best-effort failure (`{ persisted: false, errorCode }`)
  or throws with a `code`.
- Scope is `nas/local`. Rows are findable by `Scope='nas/local'` and by
  `JSON_VALUE(Metadata,'$.app') = 'toolbox-nas'`; the `ToolExecutions.Source` column
  is limited to `mcp | router | desktop`, so the NAS daemon writes `desktop`.

### The migration rule

**Migrations run only from `scripts/register-nas.mjs`.** `store.init()` replays the
whole migration set unless the store is created with `migrate: false`, and on the
reference host the first `agent.ApplyMigration` statement measured **46 s** (a cold
first touch of any distinct statement costs 6–12 s). Therefore:

- `src/persist.ts` (`connectStore`), `src/index.ts` startup and every request path
  must use `migrate: false`.
- `scripts/nas-status.mjs`, `scripts/track-checkpoint.mjs`, `scripts/record-release.mjs`
  and `scripts/register-assets.mjs` must use `migrate: false`.
- Always pass `sql.commandTimeoutSeconds` inside the **2–60** range the package accepts;
  the 20 s default is too small for a cold instance.
- After a timeout the PowerShell host is poisoned (`SQL_RESTART_REQUIRED`): a retry
  must build a **fresh** `createPersistence()` instance in a new process, never reuse
  the failed one.

### Redaction contract

Anything written must pass the recorder's `redact()` first, because the package
rejects rather than sanitises: `safeMetadata` **throws** on a key named `token`,
`password`, `secret`, `credential(s)`, `authorization`, `cookie`, `body`, `headers`,
`message(s)`, `prompt`, `response`…, and `assertSafeText` throws on any string that
looks like a secret (emails, `Bearer …`, JWTs, `sk-…`, URLs with embedded
credentials). Limits: 8 000 characters per string, 16 384 bytes per metadata blob,
depth ≤ 8, keys matching `^[A-Za-z][A-Za-z0-9_.-]{0,63}$`, identifiers matching
`^[A-Za-z0-9_.:@/-]{1,256}$`.

`redact()` therefore drops unsafe keys (it does not echo the key name, which would
itself disclose the value's purpose), caps depth at 6, truncates arrays to 100 items,
rewrites secret-shaped substrings, and keeps a byte budget. Context content is capped
at 7 800 characters, task titles at 500, checkpoint summaries at 2 000.
`test/persist.test.ts` asserts the redacted output passes the real
`safeMetadata`/`assertSafeText` when the sibling checkout is reachable, and is
skipped otherwise.

## 6. Widgets and the portable bundle

Three widgets, in this fixed order everywhere they are listed:
`crypto-watch`, `gmail-announcer`, `resource-monitor`. The bundle format is
`format: 'toolbox-widgets'`; export strips credentials to a `credentialsRef`, import
applies settings only and reports `missingCredentials` so the operator re-enters the
App Password locally.

## 7. Testing

`npm test` compiles with `tsc` and runs `node --test` against `dist/`; tests import
`../dist/*.js`, never `../src/*.js`. Route modules are tested in isolation against a
bare Fastify instance, and the whole app through `buildApp(...)` + `app.inject()` so
no port is bound. Persistence tests inject a stub store, so the suite passes with SQL
Server unreachable. The CI matrix covers Windows and Linux (`libsecret-1-dev`).
