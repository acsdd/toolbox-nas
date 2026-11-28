/**
 * Local settings store for toolbox-nas.
 *
 * Lives in ~/.toolbox-nas (or %TOOLBOX_NAS_HOME%). The file is written with
 * owner-only permissions. Gmail credentials are stored in the OS credential store.
 *
 * Version 2 adds the `announce` block (schedule + webhook targets). Version 1
 * files load unchanged and are rewritten as version 2 on the next save.
 */
import { mkdir, readFile, writeFile, rename, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import os from 'node:os'
import { randomUUID } from 'node:crypto'
import type { CredentialStore } from './credentials.js'

export interface NotifyTarget {
  kind: 'webhook'
  url: string
  label?: string
}

export interface AnnounceSettings {
  enabled: boolean
  intervalSec: number
  targets: NotifyTarget[]
}

export interface StoredSettings {
  version: 1 | 2
  cryptoWatchlist: string[]
  gmail: { email: string; credentialRef: string; notifications: boolean } | null
  resource: { diskPath?: string; showProcesses: boolean }
  announce: AnnounceSettings
}

export const ANNOUNCE_MIN_INTERVAL = 30
export const ANNOUNCE_MAX_INTERVAL = 3600
export const ANNOUNCE_MAX_TARGETS = 8

export const DEFAULT_SETTINGS: StoredSettings = {
  version: 2,
  cryptoWatchlist: ['bitcoin', 'ethereum', 'solana'],
  gmail: null,
  resource: { showProcesses: true },
  announce: { enabled: false, intervalSec: 120, targets: [] }
}

export function configDir(): string {
  return process.env.TOOLBOX_NAS_HOME ?? join(os.homedir(), '.toolbox-nas')
}

export function configPath(): string {
  return join(configDir(), 'settings.json')
}

/** Accept only http(s) webhook endpoints; anything else is dropped. */
function safeUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null
  try {
    const u = new URL(value)
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.toString() : null
  } catch {
    return null
  }
}

/** Normalize an announce block read from disk; a missing block yields defaults. */
function normalizeAnnounce(value: unknown): AnnounceSettings {
  const raw = (value ?? {}) as { enabled?: unknown; intervalSec?: unknown; targets?: unknown }
  const targets: NotifyTarget[] = Array.isArray(raw.targets)
    ? raw.targets
        .map((entry) => {
          const target = entry as { url?: unknown; label?: unknown }
          const url = safeUrl(target?.url)
          if (!url) return null
          return {
            kind: 'webhook' as const,
            url,
            ...(typeof target.label === 'string' ? { label: target.label.slice(0, 60) } : {})
          }
        })
        .filter((entry): entry is NotifyTarget => entry !== null)
        .slice(0, ANNOUNCE_MAX_TARGETS)
    : []
  const parsed = Number(raw.intervalSec)
  const intervalSec = Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_SETTINGS.announce.intervalSec
  return {
    enabled: raw.enabled === true,
    intervalSec: Math.min(ANNOUNCE_MAX_INTERVAL, Math.max(ANNOUNCE_MIN_INTERVAL, intervalSec)),
    targets
  }
}

export async function loadSettings(store: CredentialStore): Promise<StoredSettings> {
  let raw: any
  try { raw = JSON.parse(await readFile(configPath(), 'utf8')) }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return structuredClone(DEFAULT_SETTINGS)
    throw new Error('Could not read NAS settings; credential migration was not attempted.', { cause: error })
  }
  const gmail = raw.gmail && typeof raw.gmail.email === 'string' ? raw.gmail : null
  let credentialRef = typeof gmail?.credentialRef === 'string' ? gmail.credentialRef : ''
  const legacyPassword = typeof gmail?.password === 'string' ? gmail.password : ''
  if (gmail && legacyPassword) {
    credentialRef ||= randomUUID()
    await store.set(credentialRef, legacyPassword)
  }
  const settings: StoredSettings = {
    // A file written by v1 is upgraded in place on the next save; the shape
    // below is total, so every missing key falls back to its default.
    version: 2,
    cryptoWatchlist: Array.isArray(raw.cryptoWatchlist) ? raw.cryptoWatchlist : [...DEFAULT_SETTINGS.cryptoWatchlist],
    gmail: gmail && credentialRef ? { email: gmail.email, credentialRef, notifications: gmail.notifications !== false } : null,
    resource: { diskPath: typeof raw.resource?.diskPath === 'string' ? raw.resource.diskPath : undefined, showProcesses: raw.resource?.showProcesses !== false },
    announce: normalizeAnnounce(raw.announce)
  }
  if (legacyPassword) await saveSettings(settings)
  return settings
}

export async function saveSettings(settings: StoredSettings): Promise<void> {
  const target = configPath()
  await mkdir(dirname(target), { recursive: true })
  const temp = target + '.' + randomUUID() + '.tmp'
  // Version is pinned here so a caller holding a v1 object still upgrades.
  const payload = JSON.stringify({ ...settings, version: 2 satisfies StoredSettings['version'] }, null, 2)
  try {
    await writeFile(temp, payload, { encoding: 'utf8', mode: 0o600, flag: 'wx' })
    await rename(temp, target)
  } finally { await rm(temp, { force: true }).catch(() => {}) }
}
