# toolbox-nas — App Assessment (2026-11-28)

**Repo:** `D:\Projects\toolbox\toolbox-nas` · remote `https://github.com/acsdd/toolbox-nas.git`
**HEAD:** `637632b` "Adopt the family foundation in the NAS dashboard" (2026-11-27 17:19) · `main` clean, in sync with origin
**Declared status:** `internal_UAT` · version `0.1.0` · **no git tags**
**Scope of this assessment:** source read of all 5 files in `src/`, both test files, CI workflow, README, plus a full-tree search of the `ToolboxContext` SQL database.

---

## 1. What the app is

A local-first Fastify daemon that serves the three shared family widgets — crypto watch, Gmail announcer, resource monitor — over a token-protected JSON API with a single-page dashboard on `127.0.0.1:3852`, and exchanges the portable `toolbox-widgets` bundle format with `toolbox-desktop` and `toolbox-mcp`.

Codebase size: 5 source files (`config.ts`, `credentials.ts`, `index.ts`, `server.ts`, `services.ts`), roughly 600 lines total, plus 2 test files (182 lines). No runtime deps beyond `fastify`, `@napi-rs/keyring`, and the sibling `@toolbox/widgets` checkout.

## 2. Strengths (keep these)

**Security posture is genuinely good for a v0.1.** Token comparison uses `timingSafeEqual` with an explicit length guard (`src/server.ts:183-185`); DNS-rebind and origin checks reject foreign `Host`/`Origin`/`Sec-Fetch-Site` before any route runs (`src/server.ts:175-181`); LAN binding is refused unless a specific host, TLS cert/key and a ≥32-char token are all present (`src/index.ts:20-23`); the settings file is written `wx` to a temp path, then renamed, with mode `0o600` (`src/config.ts:61-66`); Gmail App Passwords live in the OS credential store and never in JSON (`src/credentials.ts`), and a plaintext legacy setting is migrated to the keyring before the file is rewritten (`src/config.ts:45-55`). Bundle export strips secrets to a `credentialsRef` (`src/services.ts:199`).

**Failure handling around the credential store is transactional.** `gmailConnect` writes the secret first, rolls the setting back and deletes the orphaned credential if persisting settings fails (`src/services.ts:128-133`); `gmailDisconnect` restores the previous state if the save throws (`src/services.ts:146-149`). This is the right shape and is worth preserving in later refactors.

**Family alignment is done, not pending.** The dashboard embeds `WIDGET_HOST_CSS`, the family design tokens, NAS blue `#73b5ee`, a night/day theme with a persisted choice, focus rings, forced-colors and reduced-motion handling (`src/server.ts:16-70`), and brand assets are complete in `brand-assets/app-family-v1/toolbox-nas/` (icons 16→1024, `.ico`, `.svg`, `presentation.png`/`.svg`).

**Network calls have timeouts at the layer that owns them** — `AbortSignal.timeout(15000)` for CoinGecko, 20 s connect/greeting/socket timeouts for IMAP, 6 s for the process probe. No hardening needed there.

## 3. Findings, by severity

### High

**H1 — Validation failures return HTTP 500, so the API can't be used programmatically.** Every thrown error falls through to Fastify's default handler. An empty watchlist (`normalizeWatchlist` throws) and a malformed bundle (`parseBundle` throws) both answer 500 — and the tests assert that wrong behaviour as expected (`test/api.test.ts:128`, `:156`). A caller cannot distinguish "your input was bad" from "the server broke", and 5xx responses on client error will poison any retry logic in the apps that consume this API.

**H2 — Zero persistence footprint.** A full-tree search of `ToolboxContext` across every text column of all 24 `agent.*` tables returned no match for "nas": no tasks, no context items, no configurations, no history events, no assets, no release evidence. Every sibling app in the family records its state in that store; this app is invisible to family-level auditing, and the UAT claim has no recorded evidence behind it.

**H3 — "Announcer" doesn't announce.** `fetchGmailInbox` is called only on demand, and `formatMailNotice` from widget core (`src/widgets/gmail-announcer.ts:206`) is never imported (`src/services.ts:5-22`). Nothing runs on a schedule and the `notifications: true` flag is persisted (`src/config.ts:16`, `src/services.ts:131`) but read by no code path. The widget's advertised behaviour requires a user to press a button.

**H4 — No liveness surface and no shutdown path.** There is no `/api/health` or `/healthz`, so nothing (router, AstrLink gateway, VM test harness) can probe the daemon, and `src/index.ts` installs no `SIGINT`/`SIGTERM` handler — the process dies without `app.close()`, leaving the keyring handle and any in-flight request unclosed.

### Medium

**M1 — Dashboard has no controls for four routes the API already serves.** `/api/crypto/watchlist` (POST), `/api/crypto/series`, `/api/system/processes` and `/api/gmail/connect` have no UI: the watchlist is fixed to the three defaults for anyone using only the dashboard, price history is unreachable, the process list is unreachable, and Gmail can only be connected by hand-crafting a POST (`src/server.ts:79-89`, `:201-218`).

**M2 — No rate limiting or lockout on the bearer token.** The `onRequest` hook does one constant-time compare per request with no delay, cap, or per-source counter (`src/server.ts:182-186`). Acceptable on loopback, weak for the documented LAN mode.

**M3 — Token entry is a `prompt()` into `sessionStorage`.** `src/server.ts:133-143` asks for the token in a browser dialog and caches it per tab; a wrong token loops the prompt twice then throws a bare `Error` that surfaces nowhere — `boot()` has no `.catch()` (`src/server.ts:166`), so a bad token leaves the dashboard showing literal `…` with an unhandled rejection in the console.

**M4 — Server assembly is untestable and monolithic.** `buildApp` inlines the entire HTML page and all 13 routes in one file (`src/server.ts:9-228`), which forces every future change through the same file and blocks parallel work. `buildTestApp` constructs a fresh app per test, which is fine, but no test covers startup guards, TLS, or the LAN rejection rules.

**M5 — Gmail connect/check block the request for up to 20 s.** `gmailConnect`/`gmailCheck` await a full IMAP fetch inside the handler (`src/services.ts:123-176`); the dashboard has no in-flight state, so the button appears to do nothing on a slow network. `crypto.checking` exists as a flag (`src/services.ts:96`) but the dashboard never reads it.

**M6 — Version strings are hardcoded in three places.** `USER_AGENT = 'toolbox-nas/0.1.0 ...'` (`src/services.ts:27`), the README status badge, and `package.json` can drift independently, and nothing stamps the running build.

### Low

**L1 — No CHANGELOG, no git tag, no release process.** Zero tags at 0.1.0 despite the repo shipping a GitHub Pages site and a public remote.

**L2 — CI is Windows-only and unmeasured.** `.github/workflows/ci.yml` runs one `windows-latest` job doing typecheck + test. No Linux leg (even though `credentials.ts:10` has a Linux secret-service branch), no coverage gate, no dependency audit, no artifact.

**L3 — No tests for the riskiest logic.** `test/credentials.test.ts` is 23 lines; nothing covers the plaintext→keyring migration in `config.ts:45-55`, the rollback paths in `services.ts:132`/`:148`, the startup guards in `index.ts:17-23`, or `importWidgets` for the gmail-announcer case that clears a live credential (`services.ts:242-251`).

**L4 — Docs stop at the README.** `docs/` contains only the Pages landing `index.html`; there is no architecture note, no ADR for the security choices worth keeping, and no acceptance-test checklist backing the `internal_UAT` badge.

**L5 — No request logging.** `Fastify({ logger: false })` (`src/server.ts:172`) — deliberate for a token-bearing local API, but with no opt-in log there is no way to diagnose a LAN TLS/token problem from the daemon side.

## 4. Position in the family

`toolbox-nas` is the only family app that shares widgets but keeps none of its own history. `toolbox-desktop`, `toolbox-mcp`, `toolbox-router`, `toolbox-llamafarm` and `toolbox-ndx` all either persist to `ToolboxContext` or are covered by the consolidation plan recorded there; NAS is absent from both. The `ROADMAP.md` at the container root does not mention NAS at all, so the app has no stated next milestone. Closing H2 and adding the app to the roadmap is the single highest-leverage move for continuity: it makes every later finding above trackable.

## 5. Recommended direction

Take it from `internal_UAT` to `v0.2.0 released` in four parallel tracks that don't touch the same files: (A) API contract and lifecycle — fixes H1, H4, M2, M4; (B) dashboard capability — fixes M1, M3, M5; (C) announcement engine — fixes H3; (D) persistence, release and docs — fixes H2, M6, L1–L5. Track D is the one that records the other three as it goes.
