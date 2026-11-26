import { AsyncEntry } from '@napi-rs/keyring'

export interface CredentialStore {
  set(ref: string, value: string): Promise<void>
  get(ref: string): Promise<string | null>
  delete(ref: string): Promise<void>
}

export function createNativeCredentialStore(): CredentialStore {
  const entry = (ref: string) => new AsyncEntry('toolbox-nas/gmail', ref, process.platform === 'linux' ? { linux: { store: 'secret-service' as const } } : undefined)
  return { set: (ref, value) => entry(ref).setPassword(value), get: (ref) => entry(ref).getPassword(), delete: async (ref) => { await entry(ref).deletePassword() } }
}
