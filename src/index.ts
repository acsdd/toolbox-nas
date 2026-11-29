#!/usr/bin/env node
/**
 * toolbox-nas entry point: starts the web app on localhost.
 * TOOLBOX_NAS_HOST / TOOLBOX_NAS_PORT override the bind address and port.
 * LAN binding requires an explicit token and a specific host.
 */
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createServices, settingsSnapshot } from './services.js'
import { buildApp } from './server.js'
import { announceRoutes } from './routes/announce.js'
import { systemRoutes, WIDGET_IDS } from './routes/system.js'
import { connectStore, createRecorder, sqlEnabled } from './persist.js'
import { APP_NAME } from './version.js'

const host = process.env.TOOLBOX_NAS_HOST ?? '127.0.0.1'
const port = Number(process.env.TOOLBOX_NAS_PORT ?? 3852)

const certPath = process.env.TOOLBOX_NAS_TLS_CERT
const keyPath = process.env.TOOLBOX_NAS_TLS_KEY
if (Boolean(certPath) !== Boolean(keyPath)) throw new Error('Both TOOLBOX_NAS_TLS_CERT and TOOLBOX_NAS_TLS_KEY are required for TLS.')
const tls = certPath && keyPath ? { cert: readFileSync(certPath), key: readFileSync(keyPath) } : undefined
const loopback = ['127.0.0.1', 'localhost', '::1'].includes(host.toLowerCase())
if (!loopback && (['0.0.0.0', '::'].includes(host) || !(process.env.TOOLBOX_NAS_TOKEN && process.env.TOOLBOX_NAS_TOKEN.length >= 32) || !tls)) {
  throw new Error('LAN binding requires a specific host, TLS certificate and key, and TOOLBOX_NAS_TOKEN of at least 32 characters.')
}
if (process.env.TOOLBOX_NAS_TOKEN && process.env.TOOLBOX_NAS_TOKEN.length < 32) throw new Error('TOOLBOX_NAS_TOKEN must be at least 32 characters.')
const token = process.env.TOOLBOX_NAS_TOKEN || randomBytes(32).toString('hex')
const services = createServices()
await services.init()

// ToolboxContext is opt-in (TOOLBOX_NAS_SQL=1). connectStore never throws, never
// migrates and returns null when the package or the instance is unavailable, so a
// cold database can only ever cost startup time, never correctness. The recorder
// then answers every call with { persisted: false }.
const store = await connectStore()
const recorder = createRecorder({ enabled: sqlEnabled() && Boolean(store), store })

// Port 0 asks the OS for an ephemeral port; the Host-header guard would then
// never match, so skip it and validate the real port is reported at startup.
// maxAuthFailures is only forced when the operator sets it: server.ts derives a
// sane default (throttled off loopback, 10 failures elsewhere) from the host.
const authFailures = Number(process.env.TOOLBOX_NAS_MAX_AUTH_FAILURES)
const app = buildApp(services, {
  token,
  host,
  port: port || undefined,
  tls,
  ...(Number.isFinite(authFailures) && authFailures >= 0 ? { maxAuthFailures: authFailures } : {}),
  routes: [
    announceRoutes,
    (instance) => systemRoutes(instance, services, { recorder, widgets: WIDGET_IDS })
  ]
})

// Request telemetry costs a SQL write per call, so it is registered only when the
// operator opted in. app.ready() forces the plugin (and therefore the hook) to
// settle before listen(); listen would do it anyway, this just makes it explicit.
if (recorder.enabled) {
  app.addHook('onResponse', async (request, reply) => {
    if (!request.url.startsWith('/api/')) return
    const outcome = reply.statusCode >= 500 ? 'error'
      : reply.statusCode === 401 || reply.statusCode === 403 ? 'denied'
        : reply.statusCode === 429 ? 'cancelled'
          : 'ok'
    await recorder.heartbeat({ route: request.url.split('?')[0], ms: reply.elapsedTime ?? 0, outcome, statusCode: reply.statusCode })
  })
  await app.ready()
}

await app.listen({ host, port })
const boundPort = (app.server.address() as { port: number } | null)?.port ?? port
console.log(`${APP_NAME} ready: ${tls ? 'https' : 'http'}://${host}:${boundPort}/`)
if (loopback && !process.env.TOOLBOX_NAS_TOKEN) console.log(`Local access token: ${token}`)
console.log(`ToolboxContext: ${recorder.enabled ? 'connected' : sqlEnabled() ? 'requested but unavailable' : 'disabled (set TOOLBOX_NAS_SQL=1)'}`)
if (recorder.enabled) await recorder.saveSettings(await settingsSnapshot(services))

let closing = false
async function shutdown(signal: string): Promise<void> {
  if (closing) return
  closing = true
  console.log(`${APP_NAME} received ${signal}, closing`)
  const hardExit = setTimeout(() => process.exit(1), 5_000)
  hardExit.unref()
  try {
    // Track C owns services.close() (it stops the announce timer); the cast keeps
    // the daemon buildable before that lands. The recorder closes last: the SQL
    // PowerShell host is released once no request can still reach it.
    const closable = services as { close?: () => Promise<void> }
    await closable.close?.()
    await app.close()
    await recorder.close()
    clearTimeout(hardExit)
    process.exit(0)
  } catch (error) {
    console.error('shutdown failed:', error instanceof Error ? error.message : error)
    process.exit(1)
  }
}
process.on('SIGINT', () => void shutdown('SIGINT'))
process.on('SIGTERM', () => void shutdown('SIGTERM'))
