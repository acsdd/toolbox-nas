/**
 * Delivery of widget notices to the outside world.
 *
 * Webhook only for now; the seam accepts more kinds later. Nothing here ever
 * throws: a dead endpoint is reported as a failed NotifyResult so the daemon
 * keeps running. Errors are scrubbed of any credentials embedded in the target
 * URL, and the payload carries only the summary produced by formatMailNotice
 * (counts, sender, subject) — never a password, token or message body.
 */
import type { FetchLike, MailNotice } from '@toolbox/widgets'
import type { NotifyTarget } from './config.js'
import { APP_NAME, APP_VERSION, REPO_URL } from './version.js'

export type { NotifyTarget }

export interface NotifyResult {
  ok: boolean
  detail: string
  at: string
}

/** Default per-request budget. Long enough for a lazy relay, short enough to never stall a tick. */
export const WEBHOOK_TIMEOUT_MS = 8000

export function webhookPayload(notice: MailNotice) {
  return {
    app: APP_NAME,
    version: APP_VERSION,
    source: 'gmail-announcer',
    site: REPO_URL,
    title: notice.title,
    body: notice.body,
    at: new Date().toISOString()
  }
}

function safeUrl(value: unknown): URL | null {
  try {
    const u = new URL(String(value))
    return u.protocol === 'http:' || u.protocol === 'https:' ? u : null
  } catch {
    return null
  }
}

/** Strip credentials so a transport error message cannot echo them back. */
function redact(detail: string, url: URL): string {
  let out = detail
  if (url.password) out = out.split(url.password).join('***')
  if (url.username) out = out.split(url.username).join('***')
  return out.replace(/([a-z][a-z\d+.-]*:\/\/)[^\s/]*@/gi, '$1***@').slice(0, 200)
}

/** Normalized http(s) endpoint for a target, or null when it is unusable. Shared with the settings layer. */
export function webhookUrl(value: unknown): string | null {
  return safeUrl(value)?.toString() ?? null
}

export async function deliver(
  target: NotifyTarget,
  notice: MailNotice,
  options: { fetchImpl?: FetchLike; timeoutMs?: number } = {}
): Promise<NotifyResult> {
  const at = new Date().toISOString()
  const url = safeUrl(target?.url)
  if (!url) return { ok: false, detail: 'Webhook URL must be http(s)', at }
  const run = options.fetchImpl ?? fetch
  try {
    const res = await run(url.toString(), {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'user-agent': `${APP_NAME}/${APP_VERSION}` },
      body: JSON.stringify(webhookPayload(notice)),
      signal: AbortSignal.timeout(options.timeoutMs ?? WEBHOOK_TIMEOUT_MS)
    })
    return { ok: res.status >= 200 && res.status < 300, detail: 'HTTP ' + res.status, at }
  } catch (cause) {
    return { ok: false, detail: redact(cause instanceof Error ? cause.message : String(cause), url), at }
  }
}

/** Fire every target at once; each one reports independently. */
export async function fanOut(
  targets: NotifyTarget[],
  notice: MailNotice,
  options: { fetchImpl?: FetchLike; timeoutMs?: number } = {}
): Promise<NotifyResult[]> {
  return Promise.all(targets.map((target) => deliver(target, notice, options)))
}
