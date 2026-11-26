/**
 * Local settings store for toolbox-nas.
 *
 * Lives in ~/.toolbox-nas (or %TOOLBOX_NAS_HOME%). The file is written with
 * owner-only permissions. Gmail credentials are stored in the OS credential store.
 */
import { mkdir, readFile, writeFile, rename, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import os from 'node:os'
import { randomUUID } from 'node:crypto'
import type { CredentialStore } from './credentials.js'

export interface StoredSettings {
  version: 1
  cryptoWatchlist: string[]
  gmail: { email: string; credentialRef: string; notifications: boolean } | null
  resource: { diskPath?: string; showProcesses: boolean }
}

const DEFAULTS: StoredSettings = {
  version: 1,
  cryptoWatchlist: ['bitcoin', 'ethereum', 'solana'],
  gmail: null,
  resource: { showProcesses: true }
}

export function configDir(): string {
  return process.env.TOOLBOX_NAS_HOME ?? join(os.homedir(), '.toolbox-nas')
}

export function configPath(): string {
  return join(configDir(), 'settings.json')
}

export async function loadSettings(store: CredentialStore): Promise<StoredSettings> {
  let raw: any
  try { raw = JSON.parse(await readFile(configPath(), 'utf8')) }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return structuredClone(DEFAULTS)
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
    version: 1,
    cryptoWatchlist: Array.isArray(raw.cryptoWatchlist) ? raw.cryptoWatchlist : DEFAULTS.cryptoWatchlist,
    gmail: gmail && credentialRef ? { email: gmail.email, credentialRef, notifications: gmail.notifications !== false } : null,
    resource: { diskPath: typeof raw.resource?.diskPath === 'string' ? raw.resource.diskPath : undefined, showProcesses: raw.resource?.showProcesses !== false }
  }
  if (legacyPassword) await saveSettings(settings)
  return settings
}

export async function saveSettings(settings: StoredSettings): Promise<void> {
  const target = configPath()
  await mkdir(dirname(target), { recursive: true })
  const temp = target + '.' + randomUUID() + '.tmp'
  try {
    await writeFile(temp, JSON.stringify(settings, null, 2), { encoding: 'utf8', mode: 0o600, flag: 'wx' })
    await rename(temp, target)
  } finally { await rm(temp, { force: true }).catch(() => {}) }
}
