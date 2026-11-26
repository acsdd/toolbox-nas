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

## API

| Route | What it does |
| --- | --- |
| `GET /` | Dashboard page |
| `GET /api/overview` | All three widgets at a glance |
| `POST /api/crypto/refresh` · `POST /api/crypto/watchlist` · `GET /api/crypto/series?id&days` | CoinGecko watchlist and price history |
| `GET /api/gmail` · `POST /api/gmail/check` · `POST /api/gmail/connect` · `POST /api/gmail/disconnect` | Read-only Gmail IMAP checks (App Password, 16 chars) |
| `GET /api/system/stats` · `GET /api/system/processes` | CPU / memory / disk and top processes |
| `GET /api/widgets/export` · `POST /api/widgets/import` | Portable widget bundles |

## Run

Requires Node.js 22+. The sibling `toolbox-widgets` repo must be checked out next to this one.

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

Settings live in `~/.toolbox-nas/settings.json` (override with `TOOLBOX_NAS_HOME`).
Gmail App Passwords are held in the operating-system credential store. Existing
plaintext settings are migrated after secure storage succeeds; if the credential
store is unavailable, startup fails and the original settings are preserved.

## Development

```bash
npm test           # build + node:test suite (uses fastify.inject, no ports)
npm run typecheck
```

## License

MIT — see [LICENSE](LICENSE).
