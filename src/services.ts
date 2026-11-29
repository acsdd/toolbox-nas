/**
 * Widget services for toolbox-nas: thin stateful wrappers around
 * @toolbox/widgets with local persistence and the portable bundle format.
 */
import {
  createResourceMonitor,
  fetchGmailInbox,
  formatMailNotice,
  friendlyGmailError,
  fetchMarkets,
  fetchSeries,
  normalizeWatchlist,
  parseBundle,
  serializeBundle,
  validateGmailSetup,
  type CryptoCoin,
  type CryptoSeries,
  type FetchLike,
  type GmailCheckResult,
  type GmailMessage,
  type MailNotice,
  type ResourceStats,
  type TopProcess,
  type WidgetBundleEntry
} from '@toolbox/widgets'
import {
  ANNOUNCE_MAX_INTERVAL,
  ANNOUNCE_MAX_TARGETS,
  ANNOUNCE_MIN_INTERVAL,
  DEFAULT_SETTINGS,
  loadSettings,
  saveSettings,
  type NotifyTarget,
  type StoredSettings
} from './config.js'
import { createNativeCredentialStore, type CredentialStore } from './credentials.js'
import { fanOut, webhookUrl, type NotifyResult } from './notify.js'
import { createScheduler, type CheckOutcome } from './scheduler.js'
import { USER_AGENT } from './version.js'
import { randomUUID } from 'node:crypto'

export { USER_AGENT }

interface ServicesOptions {
  fetchImpl?: FetchLike
  credentialStore?: CredentialStore
}

export interface CryptoState {
  watchlist: string[]
  coins: CryptoCoin[]
  missing: string[]
  checking: boolean
  lastCheck: number | null
  error: string | null
}

export interface GmailState {
  configured: boolean
  email: string
  lastCheck: number | null
  unread: number
  messages: GmailCheckResult['messages']
  error: string | null
}

export function createServices(options: ServicesOptions = {}) {
  const credentials = options.credentialStore ?? createNativeCredentialStore()
  const fetchOptions = { userAgent: USER_AGENT, fetchImpl: options.fetchImpl }
  const settings: { current: StoredSettings } = { current: structuredClone(DEFAULT_SETTINGS) }
  const crypto: CryptoState = {
    watchlist: [],
    coins: [],
    missing: [],
    checking: false,
    lastCheck: null,
    error: null
  }
  let gmail: GmailState = {
    configured: false,
    email: '',
    lastCheck: null,
    unread: 0,
    messages: [],
    error: null
  }
  let monitor = createResourceMonitor({})

  async function init(): Promise<void> {
    settings.current = await loadSettings(credentials)
    crypto.watchlist = normalizeWatchlist(settings.current.cryptoWatchlist)
    monitor = createResourceMonitor({ diskPath: settings.current.resource.diskPath })
    gmail = {
      configured: Boolean(settings.current.gmail),
      email: settings.current.gmail?.email ?? '',
      lastCheck: null,
      unread: 0,
      messages: [],
      error: null
    }
    // The timer only runs when the user opted in; it is unref'd, so it never
    // keeps the process alive on its own.
    applyAnnounceSchedule()
  }

  async function cryptoRefresh(): Promise<CryptoState> {
    crypto.checking = true
    crypto.error = null
    try {
      const { coins, missing } = await fetchMarkets(crypto.watchlist, fetchOptions)
      crypto.coins = coins
      crypto.missing = missing
      crypto.lastCheck = Date.now()
    } catch (cause) {
      crypto.error = cause instanceof Error ? cause.message : String(cause)
    } finally {
      crypto.checking = false
    }
    return crypto
  }

  async function cryptoSetWatchlist(value: unknown): Promise<CryptoState> {
    crypto.watchlist = normalizeWatchlist(value)
    crypto.coins = []
    settings.current.cryptoWatchlist = [...crypto.watchlist]
    await saveSettings(settings.current)
    return cryptoRefresh()
  }

  async function cryptoSeries(id: unknown, days: unknown): Promise<CryptoSeries> {
    return fetchSeries(id, days, fetchOptions)
  }

  async function gmailConnect(input: unknown): Promise<GmailState> {
    const setup = validateGmailSetup(input)
    const result = await fetchGmailInbox(setup.email, setup.password).catch((cause) => {
      throw new Error(friendlyGmailError(cause))
    })
    const previous = settings.current.gmail
    const ref = randomUUID()
    await credentials.set(ref, setup.password)
    settings.current.gmail = { email: setup.email, credentialRef: ref, notifications: true }
    try { await saveSettings(settings.current) } catch (error) { settings.current.gmail = previous; await credentials.delete(ref).catch(() => {}); throw error }
    if (previous) await credentials.delete(previous.credentialRef).catch(() => {})
    gmail = {
      configured: true,
      email: setup.email,
      lastCheck: Date.now(),
      unread: result.unread,
      messages: result.messages,
      error: null
    }
    // Connecting shows the current inbox; it must not announce the backlog.
    markSeen(result.messages)
    applyAnnounceSchedule()
    return gmail
  }

  async function gmailDisconnect(): Promise<GmailState> {
    const previous = settings.current.gmail
    settings.current.gmail = null
    try { await saveSettings(settings.current) } catch (error) { settings.current.gmail = previous; throw error }
    if (previous) await credentials.delete(previous.credentialRef).catch(() => {})
    gmail = { configured: false, email: '', lastCheck: null, unread: 0, messages: [], error: null }
    seen.clear()
    applyAnnounceSchedule()
    return gmail
  }

  async function gmailCheck(): Promise<GmailState> {
    const account = settings.current.gmail
    if (!account) {
      gmail.error = 'Gmail is not connected. Connect with an App Password first.'
      return gmail
    }
    try {
      const password = await credentials.get(account.credentialRef)
      if (!password) throw new Error('Gmail credential is missing; reconnect Gmail.')
      const result = await fetchGmailInbox(account.email, password)
      gmail = {
        configured: true,
        email: account.email,
        lastCheck: Date.now(),
        unread: result.unread,
        messages: result.messages,
        error: null
      }
      // The dashboard just showed these, so the scheduler must not announce them too.
      markSeen(result.messages)
    } catch (cause) {
      gmail.error = friendlyGmailError(cause)
    }
    return gmail
  }

  /* ---------------------------------------------------------------- announce */

  /** Message keys already announced (or already shown), so a check never repeats a notice. */
  const seen = new Set<string>()
  const SEEN_LIMIT = 500
  let lastNotices: Array<{ notice: MailNotice; results: NotifyResult[]; at: string }> = []

  function messageKey(message: GmailMessage): string {
    return `${message.uid}|${message.from}|${message.subject}|${message.date ?? ''}`
  }

  /** Marking is bounded: the oldest keys leave first, so a big inbox cannot grow the set forever. */
  function markSeen(messages: GmailMessage[]): void {
    for (const message of messages) seen.add(messageKey(message))
    while (seen.size > SEEN_LIMIT) {
      const oldest = seen.values().next().value
      if (oldest === undefined) break
      seen.delete(oldest)
    }
  }

  /**
   * One announcement pass: read the INBOX, keep only messages never seen, and
   * hand the summary to the scheduler. Never throws and never blocks a request
   * (it runs on the timer, or on an explicit run-now call).
   */
  async function announceCheck(): Promise<CheckOutcome> {
    const notices: MailNotice[] = []
    let error: string | null = null
    const account = settings.current.gmail
    if (account && settings.current.announce.enabled && account.notifications) {
      try {
        const password = await credentials.get(account.credentialRef)
        if (!password) throw new Error('Gmail credential is missing; reconnect Gmail.')
        const result = await fetchGmailInbox(account.email, password)
        gmail = {
          configured: true,
          email: account.email,
          lastCheck: Date.now(),
          unread: result.unread,
          messages: result.messages,
          error: null
        }
        const fresh = result.messages.filter((message) => !seen.has(messageKey(message)))
        const notice = formatMailNotice(fresh, result.unread)
        if (notice) notices.push(notice)
        markSeen(result.messages)
      } catch (cause) {
        error = friendlyGmailError(cause)
        gmail = { ...gmail, error }
      }
    }
    return { notices, error }
  }

  const scheduler = createScheduler({
    check: async () => {
      const outcome = await announceCheck()
      const targets = settings.current.announce.targets
      for (const notice of outcome.notices) {
        const results = await fanOut(targets, notice, { fetchImpl: options.fetchImpl })
        lastNotices.unshift({ notice, results, at: new Date().toISOString() })
        if (lastNotices.length > 50) lastNotices.pop()
      }
      return outcome
    },
    minIntervalMs: ANNOUNCE_MIN_INTERVAL * 1000
  })

  /** Apply the stored settings to the timer. Starting is cheap and idempotent. */
  function applyAnnounceSchedule(): void {
    const { enabled, intervalSec } = settings.current.announce
    if (enabled) scheduler.start(intervalSec * 1000)
    else scheduler.stop()
  }

  function announceNote(): string {
    const { enabled, intervalSec, targets } = settings.current.announce
    if (!enabled) return 'Announcements are disabled.'
    if (!settings.current.gmail) return 'Connect Gmail to announce new messages.'
    if (!settings.current.gmail.notifications) return 'Gmail notifications are turned off for this account.'
    if (targets.length === 0) return 'Add a webhook target to deliver announcements.'
    return 'Announcing every ' + intervalSec + ' seconds to ' + targets.length + ' targets.'
  }

  function announceStatus() {
    return {
      settings: structuredClone(settings.current.announce),
      scheduler: scheduler.status(),
      recent: lastNotices.slice(0, 20),
      ready: settings.current.announce.enabled && Boolean(settings.current.gmail) && settings.current.announce.targets.length > 0,
      note: announceNote()
    }
  }

  /** Body: `{ enabled?: boolean, intervalSec?: number }`. Plain Errors so the API layer maps them to 400. */
  async function announceEnable(value: unknown) {
    if (!value || typeof value !== 'object') throw new Error('Announce settings must be an object.')
    const body = value as { enabled?: unknown; intervalSec?: unknown }
    if (body.enabled === undefined && body.intervalSec === undefined) throw new Error('Nothing to change in the announce settings.')
    const previous = settings.current.announce
    const enabled = body.enabled === undefined ? previous.enabled : body.enabled
    if (typeof enabled !== 'boolean') throw new Error('Enabled must be true or false.')
    let intervalSec = previous.intervalSec
    if (body.intervalSec !== undefined) {
      const parsed = Number(body.intervalSec)
      if (!Number.isFinite(parsed) || parsed <= 0) throw new Error('Interval must be a number of seconds between 30 and 3600.')
      intervalSec = Math.min(ANNOUNCE_MAX_INTERVAL, Math.max(ANNOUNCE_MIN_INTERVAL, Math.round(parsed)))
    }
    settings.current.announce = { ...previous, enabled, intervalSec }
    try {
      await saveSettings(settings.current)
    } catch (error) {
      settings.current.announce = previous
      throw error
    }
    applyAnnounceSchedule()
    return announceStatus()
  }

  async function announceAddTarget(value: unknown) {
    if (!value || typeof value !== 'object') throw new Error('Webhook target must be an object with a url.')
    const body = value as { url?: unknown; label?: unknown }
    if (body.label !== undefined && body.label !== null && typeof body.label !== 'string') throw new Error('Webhook label must be a short string.')
    const url = webhookUrl(body.url)
    if (!url) throw new Error('Webhook URL must be an http or https address.')
    const previous = settings.current.announce
    if (previous.targets.some((target) => target.url === url)) throw new Error('That webhook target is already configured.')
    if (previous.targets.length >= ANNOUNCE_MAX_TARGETS) throw new Error('Announce supports at most 8 webhook targets.')
    const label = typeof body.label === 'string' ? { label: body.label.slice(0, 60) } : {}
    const next: NotifyTarget[] = [...previous.targets, { kind: 'webhook', url, ...label }]
    settings.current.announce = { ...previous, targets: next }
    try {
      await saveSettings(settings.current)
    } catch (error) {
      settings.current.announce = previous
      throw error
    }
    return announceStatus()
  }

  async function announceRemoveTarget(value: unknown) {
    const index = Number(value)
    if (!Number.isInteger(index) || index < 0) throw new Error('Target index must be a whole number.')
    const previous = settings.current.announce
    if (index >= previous.targets.length) throw new Error('No webhook target at that index.')
    const targets = [...previous.targets]
    targets.splice(index, 1)
    settings.current.announce = { ...previous, targets }
    try {
      await saveSettings(settings.current)
    } catch (error) {
      settings.current.announce = previous
      throw error
    }
    return announceStatus()
  }

  async function announceRunNow() {
    await scheduler.runNow()
    return announceStatus()
  }

  async function close(): Promise<void> {
    scheduler.stop()
  }

  async function resourceStats(): Promise<ResourceStats> {
    return monitor.getStats()
  }


  async function resourceProcesses(): Promise<TopProcess[]> {
    if (!settings.current.resource.showProcesses) return []
    return monitor.getTopProcesses()
  }

  /** Export the current widget setup as a portable bundle (JSON string). */
  async function exportWidgets(): Promise<string> {
    const entries: WidgetBundleEntry[] = [
      { widget: 'crypto-watch', settings: { watchlist: [...crypto.watchlist] } },
      ...(settings.current.gmail
        ? [
            {
              widget: 'gmail-announcer' as const,
              settings: {
                email: settings.current.gmail.email,
                notifications: settings.current.gmail.notifications
              },
              credentialsRef: 'gmail/app-password'
            }
          ]
        : []),
      {
        widget: 'resource-monitor',
        settings: {
          ...(settings.current.resource.diskPath
            ? { diskPath: settings.current.resource.diskPath }
            : {}),
          showProcesses: settings.current.resource.showProcesses
        }
      }
    ]
    return serializeBundle(entries)
  }

  /**
   * Import a portable bundle. Widget settings are applied; credential
   * references are reported back so the caller can wire up local secrets.
   */
  async function importWidgets(value: unknown): Promise<{ applied: string[]; missingCredentials: string[] }> {
    const bundle = parseBundle(value)
    const applied: string[] = []
    const missingCredentials: string[] = []

    for (const entry of bundle.widgets) {
      switch (entry.widget) {
        case 'crypto-watch':
          await cryptoSetWatchlist((entry.settings as { watchlist: string[] }).watchlist)
          applied.push('crypto-watch')
          break
        case 'resource-monitor': {
          const resource = entry.settings as { diskPath?: string; showProcesses?: boolean }
          settings.current.resource = {
            diskPath: resource.diskPath,
            showProcesses: resource.showProcesses !== false
          }
          monitor = createResourceMonitor({ diskPath: resource.diskPath })
          await saveSettings(settings.current)
          applied.push('resource-monitor')
          break
        }
        case 'gmail-announcer':
          // Settings are kept, but the App Password must exist locally.
          const previous = settings.current.gmail
          settings.current.gmail = null
          await saveSettings(settings.current)
          if (previous) await credentials.delete(previous.credentialRef).catch(() => {})
          gmail = { configured: false, email: '', lastCheck: null, unread: 0, messages: [], error: null }
          seen.clear()
          missingCredentials.push(entry.credentialsRef ?? 'gmail/app-password')
          applied.push('gmail-announcer')
          break
      }
    }
    return { applied, missingCredentials }
  }

  return {
    init,
    close,
    get crypto() {
      return crypto
    },
    get gmail() {
      return gmail
    },
    cryptoRefresh,
    cryptoSetWatchlist,
    cryptoSeries,
    gmailConnect,
    gmailDisconnect,
    gmailCheck,
    announceStatus,
    announceEnable,
    announceAddTarget,
    announceRemoveTarget,
    announceRunNow,
    announceCheck,
    resourceStats,
    resourceProcesses,
    exportWidgets,
    importWidgets
  }
}

export type Services = ReturnType<typeof createServices>

/** Secret-free config view for the nas/settings-snapshot persistence row. */
export async function settingsSnapshot(services: Services): Promise<Record<string, unknown>> {
  let bundle: unknown = null
  try { bundle = JSON.parse(await services.exportWidgets()) } catch { bundle = null }
  return {
    watchlist: [...services.crypto.watchlist],
    gmailConfigured: services.gmail.configured,
    announce: services.announceStatus().settings,
    bundle
  }
}
