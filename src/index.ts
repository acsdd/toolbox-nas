#!/usr/bin/env node
/**
 * toolbox-nas entry point: starts the web app on localhost.
 * TOOLBOX_NAS_HOST / TOOLBOX_NAS_PORT override the bind address and port.
 * LAN binding requires an explicit token and a specific host.
 */
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createServices } from './services.js'
import { buildApp } from './server.js'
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

// Port 0 asks the OS for an ephemeral port; the Host-header guard would then
// never match, so skip it and validate the real port is reported at startup.
const app = buildApp(services, { token, host, port: port || undefined, tls })
await app.listen({ host, port })
const boundPort = (app.server.address() as { port: number } | null)?.port ?? port
console.log(`${APP_NAME} ready: ${tls ? 'https' : 'http'}://${host}:${boundPort}/`)
if (loopback && !process.env.TOOLBOX_NAS_TOKEN) console.log(`Local access token: ${token}`)

let closing = false
async function shutdown(signal: string): Promise<void> {
  if (closing) return
  closing = true
  console.log(`${APP_NAME} received ${signal}, closing`)
  const hardExit = setTimeout(() => process.exit(1), 5_000)
  hardExit.unref()
  try {
    // Track C may add services.close(); keep this optional so the daemon
    // builds without the scheduler present.
    const closable = services as { close?: () => Promise<void> }
    await closable.close?.()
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
