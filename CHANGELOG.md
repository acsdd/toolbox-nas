# Changelog

All notable changes to `toolbox-nas` are documented here. The release process is:
merge the track branches, verify on `main`, tag `vX.Y.Z`, push with `--follow-tags`.
Versions follow the version in `package.json`, which `src/version.ts` reads at
runtime and `/healthz` and `/api/system/info` report.

## 0.2.0 — 2026-11-28

Closes findings H1–H4, M1–M6 and L1–L5 of `docs/ASSESSMENT-2026-11-28.md`.

### API contract and lifecycle

- Return `4xx` for client mistakes instead of `500`. Every error body is now
  `{ "error": { "code", "message", "status" } }` with a stable machine-readable
  code: `VALIDATION`, `WATCHLIST_EMPTY`, `BUNDLE_FORMAT`, `GMAIL_SETUP`,
  `SERIES_RANGE`, `UNAUTHORIZED`, `NOT_FOUND`, `CONFLICT`, `RATE_LIMITED`, `INTERNAL`.
- Add `GET /healthz` — token-free liveness reporting `status`, `app`, `version`,
  `widgets`, `uptimeSec` and `secure`, so routers and test harnesses can probe the daemon.
- Throttle repeated bearer-token failures per source and answer `429` once the
  `maxAuthFailures` budget is spent; a successful request clears the counter.
- Shut down gracefully on `SIGINT` and `SIGTERM`: stop accepting connections,
  close the Fastify instance, release the keyring handle and the scheduler, exit `0`.
- Split the page out of `src/server.ts` into `src/dashboard.ts` and add the
  `routes?: RouteModule[]` seam on `buildApp`, so feature routes no longer edit the server.
- Take the version string from `package.json` through `src/version.ts` and
  `TOOLBOX_NAS_VERSION`, instead of hardcoding it in three places.

### Dashboard

- Replace the `prompt()` token loop with an inline token panel and a visible error
  banner; a wrong token now says so instead of leaving the page showing `…`.
- Add a watchlist editor posting to `POST /api/crypto/watchlist`, and price
  sparklines fed by `GET /api/crypto/series`.
- Add a Gmail connect/disconnect form and the top-process table
  (`GET /api/system/processes`), plus an auto-refresh toggle persisted locally.
- Show in-flight (`busy`) state on the actions that block for seconds.

### Announcement engine

- Add settings version `2` with an `announce` block: `enabled`, `intervalSec`
  (30–3600) and up to 8 `targets`.
- Deliver new Gmail messages on a schedule through webhook targets; the notifier
  accepts `http(s)` targets only and never logs message bodies.
- Run the scheduler as a single chained timer that cannot overlap itself, backing
  off exponentially after a failure and capping the delay at 15 minutes.
- Expose `GET /api/announce`, `POST /api/announce/run`, `POST /api/announce/enable`,
  `POST /api/announce/targets` and `DELETE /api/announce/targets/:index`.

### Persistence, docs and CI

- Record the app in the `ToolboxContext` store under scope `nas/local`, opt-in via
  `TOOLBOX_NAS_SQL=1`. `src/persist.ts` is best-effort: a SQL failure returns an
  `errorCode` and never throws into a route, and the daemon starts with no SQL Server.
- Add `GET /api/system/info` reporting app, version, widget inventory and
  persistence readiness.
- Add `scripts/register-nas.mjs`, `scripts/nas-status.mjs` and
  `scripts/track-checkpoint.mjs`. Migrations run only from `register-nas.mjs`;
  every other entry point opens the store with `migrate: false`.
- Add this changelog, `docs/ARCHITECTURE.md` and `docs/UAT-CHECKLIST.md`.
- Run CI on a `windows-latest` + `ubuntu-latest` matrix, install `libsecret-1-dev`
  on the Linux leg, add a coverage step, and a non-blocking `npm audit` step.

## 0.1.0

- Initial local-first widget daemon: Fastify on `127.0.0.1:3852` serving the three
  shared family widgets — crypto watch, Gmail announcer, resource monitor.
- Bearer-token API behind constant-time comparison, with `Host`/`Origin`/
  `Sec-Fetch-Site` checks and a LAN gate requiring a specific bind address, TLS
  and a token of at least 32 characters.
- Settings written to `~/.toolbox-nas/settings.json` at mode `0600` through a
  temp-file rename; Gmail App Passwords kept in the OS credential store, with a
  migration path for plaintext settings.
- Single-page dashboard on the family foundation (`WIDGET_HOST_CSS`, `--family-*`
  tokens, NAS blue `#73b5ee`, night/day theme, focus rings, reduced motion, forced colors).
- Portable `toolbox-widgets` bundle import/export shared with `toolbox-desktop` and `toolbox-mcp`.
