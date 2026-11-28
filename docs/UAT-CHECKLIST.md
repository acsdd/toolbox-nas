# UAT checklist — toolbox-nas 0.2.0

Every item maps to a finding in [`../ASSESSMENT-2026-11-28.md`](../ASSESSMENT-2026-11-28.md)
and names the command or click path that proves it. Run the suite first:
`npm run typecheck && npm test`. Items marked **(live)** need a running daemon.

Start a disposable instance for all **(live)** items:

```bash
TOOLBOX_NAS_PORT=3955 TOOLBOX_NAS_TOKEN=$(node -e "console.log('t'.repeat(40))") npm start
TOKEN=$(node -e "console.log('t'.repeat(40))")   # same 40-char token in the second shell
```

## A. API contract (H1)

| # | Acceptance item | Proof |
| --- | --- | --- |
| A1 | An empty watchlist is a client error, not a server error **(live)** | `curl -s -o /tmp/b.json -w '%{http_code}\n' -X POST -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' -d '{"watchlist":[]}' http://127.0.0.1:3955/api/crypto/watchlist` → `400`; `/tmp/b.json` contains `"code":"WATCHLIST_EMPTY"` |
| A2 | A malformed bundle answers 400 with `BUNDLE_FORMAT` **(live)** | `curl -s -X POST -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' -d '{"format":"nope"}' http://127.0.0.1:3955/api/widgets/import` → body `{"error":{"code":"BUNDLE_FORMAT",…,"status":400}}` |
| A3 | Every error body has the same three fields | `node --test test/errors.test.ts` → `carries a status and a stable code`; `errorBody()` in `src/errors.ts` returns `{ error: { code, message, status } }` |
| A4 | An unknown API route answers 404, not 500 **(live)** | `curl -s -o /dev/null -w '%{http_code}\n' -H "Authorization: Bearer $TOKEN" http://127.0.0.1:3955/api/nope` → `404` |
| A5 | A server-side fault stays 500 and leaks nothing | `test/errors.test.ts` → `maps unknown causes to 500 without leaking the cause message` (`code: INTERNAL`, `message: Internal error`) |
| A6 | Bad Gmail setup and a bad series range are 400s **(live)** | `curl -s -X POST -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' -d '{}' http://127.0.0.1:3955/api/gmail/connect` → `GMAIL_SETUP`; `…/api/crypto/series?id=bitcoin&days=0` → `SERIES_RANGE` |

## B. Liveness, throttle, shutdown (H4, M2)

| # | Acceptance item | Proof |
| --- | --- | --- |
| B1 | `/healthz` answers without a token **(live)** | `curl -s http://127.0.0.1:3955/healthz` → `status:"ok"`, `app:"toolbox-nas"`, `version:"0.2.0"`, `widgets` list, numeric `uptimeSec`, `secure:false` |
| B2 | `/` and `/healthz` are open, `/api/*` is not **(live)** | `curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3955/api/overview` → `401`; the two open paths → `200` |
| B3 | Repeated token failures lock a source out | `node --test test/security.test.ts` → `locks out a source after the configured failures and recovers on success` (401 three times, then 429 for that `x-forwarded-for`, 401 for another) |
| B4 | A locked-out source recovers after the window | `test/security.test.ts` (recovery assertion) and `buildApp(..., { maxAuthFailures })` default in `src/server.ts` |
| B5 | `SIGTERM` and `SIGINT` exit cleanly with the app closed | `node --test test/lifecycle.test.ts` → the `SIGTERM exits 0` / `SIGINT exits 0` cases; manually: start the daemon, press Ctrl-C → the closing line prints and `echo $?` is `0` |
| B6 | Nothing keeps the process alive after shutdown (scheduler timer cleared) | `test/lifecycle.test.ts` plus `services.close()` → `scheduler.stop()` |

## C. Dashboard capability (M1, M3, M5)

| # | Acceptance item | Proof (click path) |
| --- | --- | --- |
| C1 | Token entry is an inline panel, not `prompt()` | Open `http://127.0.0.1:3955/` → the `tokenBar` panel is visible, paste the token, press `tokenSave`, `tokenState` reads connected. `test/dashboard.test.ts` asserts no `prompt(` in `DASHBOARD_HTML` |
| C2 | A wrong token says so instead of showing `…` | Enter `nope` → the `banner` element shows the failure text; no unhandled rejection in the console |
| C3 | The watchlist is editable | Type `bitcoin, solana` into `watchlistInput`, press `saveWatchlist` → the card repaints; `curl -s -H "Authorization: Bearer $TOKEN" http://127.0.0.1:3955/api/overview` shows the same two ids |
| C4 | Price history is reachable from the page | Pick a range in `seriesRange` → the `sparklines` block renders one SVG per coin |
| C5 | Gmail can be connected from the page | Fill `gmailEmail` + `gmailPassword`, press `connectBtn` → status flips to configured; then disconnect. Afterwards `~/.toolbox-nas/settings.json` contains `credentialRef` and **no** password: `grep -c password ~/.toolbox-nas/settings.json` → `0` |
| C6 | Top processes are listed | Press the processes refresh → rows appear in `processTable` (matches `GET /api/system/processes`) |
| C7 | In-flight state is visible on slow actions | Press Gmail check on a slow network → the button shows its busy label while pending; `autoRefresh` toggle persists across a reload |
| C8 | Family foundation is intact | `node --test test/dashboard.test.ts` → asserts `--family-font`, `--accent: #73b5ee`, `:root[data-theme="day"]`, `toolbox.nas.appearance.theme`, the `:focus-visible` ring, reduced-motion and forced-colors blocks |

## D. Announcement engine (H3)

| # | Acceptance item | Proof |
| --- | --- | --- |
| D1 | Announce defaults to off with no targets | `node --test test/config.test.ts` → `defaults announce to disabled with no targets` |
| D2 | Settings migrate to v2 and clamp | `node --test test/config.test.ts` → `intervalSec` lands in 30..3600; a `ftp://` target is dropped on load |
| D3 | Targets are http(s) only, at most 8 **(live)** | `curl -s -X POST -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' -d '{"url":"ftp://127.0.0.1"}' http://127.0.0.1:3955/api/announce/targets` → `4xx`, not `200` |
| D4 | The scheduler runs without overlapping itself | `node --test test/scheduler.test.ts` → `does not overlap a slow check`, `backs off after a failing check` (delay capped at 15 min) |
| D5 | A webhook receives a notice | Start a receiver, add it as a target, run once: `node -e "require('node:http').createServer((q,s)=>{let b='';q.on('data',c=>b+=c);q.on('end',()=>{console.log(q.url,b);s.writeHead(202);s.end('ok')})}).listen(8080,()=>console.log('listening'))"` then `curl -s -X POST -H "Authorization: Bearer $TOKEN" http://127.0.0.1:3955/api/announce/run` → the receiver prints the notice JSON |
| D6 | Status reports the last runs **(live)** | `curl -s -H "Authorization: Bearer $TOKEN" http://127.0.0.1:3955/api/announce` → `settings`, `scheduler.running`, `scheduler.nextDelayMs`, `recent` |
| D7 | No message body or address is logged anywhere | `grep -rn "console\.log" src/` returns no request-path logging; `Fastify({ logger: false })` stays (L5 answered by the store, not stdout) |

## E. Persistence footprint (H2)

| # | Acceptance item | Proof |
| --- | --- | --- |
| E1 | The daemon starts and serves with SQL Server unreachable | `node --test test/persist.test.ts` → `stays offline-safe when no store is installed or enabled`; `npm test` passes with the SQL service stopped |
| E2 | Persistence is off by default **(live)** | `curl -s -H "Authorization: Bearer $TOKEN" http://127.0.0.1:3955/api/system/info` → `persistence.enabled:false`, `readiness:"disabled"` |
| E3 | A store failure never surfaces as a route error | `node --test test/persist.test.ts` → `writes a route execution and swallows store failures` and `propagates a best-effort store failure instead of claiming success` |
| E4 | No secret or personal datum reaches SQL | `node --test test/persist.test.ts` → `keeps secrets out of stored metadata`, `drops credential keys and secret-shaped strings from anything redacted`, `produces values the real safe-json validator accepts` |
| E5 | The app and its plan exist in ToolboxContext | `sqlcmd -S localhost -E -C -d ToolboxContext -Q "SELECT ConfigKey, SchemaVersion FROM agent.Configurations WHERE Scope='nas/local'; SELECT TaskKey, Status FROM agent.Tasks WHERE TaskKey LIKE 'nas-100-%'"` → two configuration keys (`nas/app-manifest`, `nas/plan/next-100-steps`) and five tasks |
| E6 | Request activity is recorded when opted in | Start with `TOOLBOX_NAS_SQL=1`, hit `/healthz`, `/api/system/info`, `/api/crypto/refresh`, then `sqlcmd -S localhost -E -C -d ToolboxContext -Q "SELECT TOP 10 ToolName, Status, DurationMs FROM agent.ToolExecutions WHERE Scope='nas/local' ORDER BY CreatedUtc DESC"` → recent `nas.*` rows |
| E7 | The settings snapshot lands without credentials | `sqlcmd -S localhost -E -C -d ToolboxContext -Q "SELECT LEFT(ValueJson, 400) FROM agent.Configurations WHERE ConfigKey='nas/settings-snapshot'"` → contains `cryptoWatchlist`, contains **no** `appPassword` and no `@` address |
| E8 | Read-only footprint check | `node scripts/nas-status.mjs` → `store.status()` JSON plus the NAS context count; exits non-zero with `store unreachable: …` when SQL is down |
| E9 | Only `register-nas.mjs` migrates | `grep -n "migrate" src/persist.ts scripts/*.mjs` → `migrate: false` everywhere except the header comment in `scripts/register-nas.mjs`; documented in `docs/ARCHITECTURE.md` §5 |
| E10 | Command timeouts stay inside the accepted range | `grep -n "commandTimeoutSeconds" src/persist.ts scripts/*.mjs` → every value clamped to 2..60 |

## F. Release, docs and CI (M6, L1–L5)

| # | Acceptance item | Proof |
| --- | --- | --- |
| F1 | One version source, reported everywhere | `node -p "require('./package.json').version"` = `0.2.0` = the `version` in `/healthz` = the `version` in `/api/system/info`, and `src/version.ts` is the only place the literal appears in `src/` (`grep -rn "0\.2\.0" src/`) |
| F2 | A changelog exists and covers the wave | `CHANGELOG.md` has `## 0.2.0 — 2026-11-28` and `## 0.1.0` |
| F3 | The release is tagged | `git tag -l 'v0.2.0'` → `v0.2.0` (created in Phase E Step 94); `git cat-file tag v0.2.0 \| grep -c '^gpgsig'` → `1` |
| F4 | CI runs on Windows **and** Linux | `.github/workflows/ci.yml` → `matrix.os: [windows-latest, ubuntu-latest]`; parse check: `node -e "const y=require('js-yaml'),f=require('fs');console.log(y.load(f.readFileSync('.github/workflows/ci.yml','utf8')).jobs.test.strategy.matrix.os)"` → both runners, and the file parses |
| F5 | The Linux leg can build the keyring binding | the `Install Linux secret service` step carries `if: runner.os == 'Linux'` and installs `libsecret-1-dev` |
| F6 | Dependency audit reports but does not block | the `Dependency audit` step runs `npm audit --audit-level=high` with `continue-on-error: true` |
| F7 | Coverage is measured | `npm run coverage` (needs `c8` installed) or CI's `npx --yes c8 --reporter=text node --test "test/**/*.test.ts"` → per-file percentages in the job log |
| F8 | Docs exist past the README | `docs/ARCHITECTURE.md` (request path, §2 invariants, settings v2, scheduler rules, migration rule), `docs/UAT-CHECKLIST.md` (this file), `CHANGELOG.md`, all linked from `README.md` |
| F9 | The riskiest logic is tested (L3) | `test/config.test.ts`, `test/notify.test.ts`, `test/scheduler.test.ts`, `test/announce.test.ts`, `test/security.test.ts`, `test/lifecycle.test.ts`, `test/errors.test.ts`, `test/dashboard.test.ts`, `test/persist.test.ts` all run in `npm test` |
| F10 | Runs on a NAS-class Windows host (VM) | copy `dist/` + `node_modules` to the VirtualBox guest, start `node dist/index.js`, then from the guest `curl -s http://127.0.0.1:3852/healthz` → `status:"ok"`; record the result here with the date and guest build |

## Signing off

- [ ] Sections A–E green on `main` after the tracks merge (Phase E Step 86–89)
- [ ] SQL evidence pasted under §4 of the assessment file (Phase E Step 97)
- [ ] `v0.2.0` tagged and the CI run for the tag is green, then the README badge flips to `beta`
