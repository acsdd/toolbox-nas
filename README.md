# toolbox-nas

**Status:** `internal_UAT` — under acceptance testing inside the team. ![status](https://img.shields.io/badge/status-internal_UAT-e8c35c?style=flat-square)

**Site:** <https://acsdd.github.io/toolbox-nas/> — The project landing page.

Local-first NAS companion daemon: serves the shared [Toolbox widgets](https://github.com/acsdd/toolbox-widgets) — **crypto watch**, **Gmail announcer** and **resource monitor** — over a small web API with a single-page dashboard, and speaks the same portable widget bundle format as the other apps.

Part of the Toolbox family:

| App | Repo |
| --- | --- |
| Toolbox (desktop) | [`toolbox-desktop`](https://github.com/acsdd/toolbox-desktop) |
| MCP server | [`toolbox-mcp`](https://github.com/acsdd/toolbox-mcp) |
| Shared widget core | [`toolbox-widgets`](https://github.com/acsdd/toolbox-widgets) |

Docs: [architecture](docs/ARCHITECTURE.md) · [UAT checklist](docs/UAT-CHECKLIST.md) · [changelog](CHANGELOG.md) · [assessment](docs/ASSESSMENT-2026-11-28.md)

## API

`/healthz` is the only token-free data route (plus the dashboard at `/`).
Errors answer `4xx` with `{ "error": { "code", "message", "status" } }`.

| Route | What it does |
| --- | --- |
| `GET /` | Dashboard page |
| `GET /healthz` | Liveness and build info, no token required |
| `GET /api/overview` | All three widgets at a glance |
| `POST /api/crypto/refresh` · `POST /api/crypto/watchlist` · `GET /api/crypto/series?id&days` | CoinGecko watchlist and price history |
| `GET /api/gmail` · `POST /api/gmail/check` · `POST /api/gmail/connect` · `POST /api/gmail/disconnect` | Read-only Gmail IMAP checks (App Password, 16 chars) |
| `GET /api/announce` · `POST /api/announce/run` · `POST /api/announce/enable` · `POST /api/announce/targets` · `DELETE /api/announce/targets/:index` | Announcement scheduler: status, run now, enable, manage webhook targets |
| `GET /api/system/stats` · `GET /api/system/processes` | CPU / memory / disk and top processes |
| `GET /api/system/info` | App name, version, widget inventory, persistence readiness |
| `GET /api/widgets/export` · `POST /api/widgets/import` | Portable widget bundles |

## Run

Requires Node.js 22+. The sibling `toolbox-widgets` repo must be checked out next to
this one; `toolbox-persistence` must be too, because it is a `file:` dependency (the
app still runs when its SQL Server is unreachable).

```bash
npm install
npm start          # http://127.0.0.1:3852/
```

Bind address and port come from `TOOLBOX_NAS_HOST` / `TOOLBOX_NAS_PORT`.
A random access token is printed at startup for local use; enter it in the dashboard
or send it as `Authorization: Bearer <token>` to API routes. For a persistent
local token set `TOOLBOX_NAS_TOKEN`. LAN access requires a specific bind address,
a token of at least 32 characters, and TLS files in `TOOLBOX_NAS_TLS_CERT` and
`TOOLBOX_NAS_TLS_KEY`. Keep the token private and trust the server certificate.
Repeated token failures from one source are throttled and answer `429`. `SIGINT` and
`SIGTERM` shut the daemon down cleanly.

Settings live in `~/.toolbox-nas/settings.json` (override with `TOOLBOX_NAS_HOME`).
Gmail App Passwords are held in the operating-system credential store. Existing
plaintext settings are migrated after secure storage succeeds; if the credential
store is unavailable, startup fails and the original settings are preserved.

### Announcements

New Gmail mail is delivered to webhook targets on a schedule — one chained timer,
never overlapping itself, backing off exponentially after a failure (capped at 15
minutes). At most 8 targets, `http(s)` only:

```jsonc
{
  "version": 2,
  "cryptoWatchlist": ["bitcoin"],
  "gmail": { "email": "<address>", "credentialRef": "<keyring ref>", "notifications": true },
  "resource": { "showProcesses": true },
  "announce": { "enabled": false, "intervalSec": 120, "targets": [
    { "kind": "webhook", "url": "http://127.0.0.1:8080/hook", "label": "lab" }
  ]}
}
```

### Environment

| Variable | Default | Meaning |
| --- | --- | --- |
| `TOOLBOX_NAS_HOST` | `127.0.0.1` | Bind address; a non-loopback value also needs TLS and a ≥32-char token |
| `TOOLBOX_NAS_PORT` | `3852` | Listen port |
| `TOOLBOX_NAS_TOKEN` | random, printed | Bearer token for the API |
| `TOOLBOX_NAS_HOME` | `~/.toolbox-nas` | Settings directory |
| `TOOLBOX_NAS_TLS_CERT` / `TOOLBOX_NAS_TLS_KEY` | unset | HTTPS and LAN binding |
| `TOOLBOX_NAS_VERSION` | `package.json` version | Stamps the running build (reported by `/healthz`, `/api/system/info`, `User-Agent`) |
| `TOOLBOX_NAS_SQL` | unset | `1` turns on the opt-in `ToolboxContext` recorder; every persist call is best-effort and never fails a request |
| `TOOLBOX_NAS_SQL_SERVER` | `localhost` | SQL Server instance for the recorder |
| `TOOLBOX_NAS_SQL_DATABASE` | `ToolboxContext` | Database name |
| `TOOLBOX_NAS_SQL_TIMEOUT` | `55` | Command timeout in seconds, clamped to the 2–60 range the package accepts |
| `TOOLBOX_PERSISTENCE` | sibling checkout | Path to `toolbox-persistence/src/store.mjs` when the package is not linked |

### Persistence

With `TOOLBOX_NAS_SQL=1` the daemon records request activity, a settings snapshot
(redacted — no passwords, tokens or addresses) and scheduled task state in the
`ToolboxContext` store under scope `nas/local`. The daemon starts and serves normally
when SQL Server is unreachable.

```bash
node scripts/register-nas.mjs   # the only entry point that applies migrations
node scripts/nas-status.mjs     # read-only footprint check
```

## Development

```bash
npm test           # build + node:test suite (uses fastify.inject, no ports, no SQL)
npm run typecheck
npm run coverage   # c8 node --test "test/**/*.test.ts" (requires c8)
```

CI runs the same suite on `windows-latest` and `ubuntu-latest`
(`.github/workflows/ci.yml`); the Linux leg installs `libsecret-1-dev` for
`@napi-rs/keyring`.

## License

MIT — see [LICENSE](LICENSE).
