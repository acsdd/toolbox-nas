/**
 * Operational surface: build info, widget inventory, persistence state.
 *
 * Registered as a route module, so `src/server.ts` never changes. Because the
 * RouteModule contract is `(app, services) => void`, callers that need to inject
 * the recorder wrap it: `(app) => systemRoutes(app, services, { recorder, widgets })`.
 *
 * The payload is deliberately small: no file paths, no environment, no account
 * addresses — it sits behind the bearer token but still ends up in logs.
 */
import type { FastifyInstance } from 'fastify'
import { APP_NAME, APP_VERSION, REPO_URL, USER_AGENT } from '../version.js'
import { NAS_SCOPE, SQL_TARGET } from '../persist.js'

export const WIDGET_IDS = ['crypto-watch', 'gmail-announcer', 'resource-monitor']

export interface SystemRouteOptions {
  /** Anything exposing what the recorder knows; `null` means "no SQL footprint". */
  recorder?: {
    enabled: boolean
    lastErrorCode?: string | null
    scope?: string
    describe?: () => { enabled: boolean; readiness: string; lastErrorCode: string | null }
  } | null
  widgets?: string[]
  /** Free-text build identifier, e.g. the short git sha stamped by CI. */
  build?: string
}

export async function systemRoutes(app: FastifyInstance, _services: unknown, options?: SystemRouteOptions) {
  const startedAt = Date.now()
  app.get('/api/system/info', async () => {
    const recorder = options?.recorder
    const detail = recorder?.describe?.() ?? null
    const enabled = Boolean(recorder?.enabled)
    const readiness = detail?.readiness ?? (enabled ? 'ready' : 'disabled')
    const lastErrorCode = detail?.lastErrorCode ?? (enabled ? recorder?.lastErrorCode ?? null : null)
    return {
      app: APP_NAME,
      version: APP_VERSION,
      ...(options?.build ? { build: options.build } : {}),
      useragent: USER_AGENT,
      repo: REPO_URL,
      node: process.version,
      platform: process.platform,
      arch: process.arch,
      uptimeSec: Math.round((Date.now() - startedAt) / 1000),
      widgets: options?.widgets ?? WIDGET_IDS,
      persistence: {
        enabled,
        scope: recorder?.scope ?? NAS_SCOPE,
        target: SQL_TARGET,
        readiness,
        lastErrorCode: lastErrorCode ?? null
      }
    }
  })
}

/**
 * Phase E can either wrap the module by hand or use this factory, which already
 * matches the `RouteModule` shape that `buildApp` accepts:
 *   routes: [createSystemRoutes({ recorder, widgets: WIDGET_IDS })]
 */
export function createSystemRoutes(options: SystemRouteOptions) {
  return async (app: FastifyInstance) => { await systemRoutes(app, undefined, options) }
}
