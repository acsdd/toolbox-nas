/** Single source of truth for the app identity, read by the API, UA string and /healthz. */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

export const APP_NAME = 'toolbox-nas'
export const REPO_URL = 'https://github.com/acsdd/toolbox-nas'

function fromPackageJson(): string {
  try {
    const here = dirname(fileURLToPath(import.meta.url))
    const raw = JSON.parse(readFileSync(join(here, '..', 'package.json'), 'utf8'))
    return typeof raw.version === 'string' && raw.version ? raw.version : '0.0.0'
  } catch { return '0.0.0' }
}

export const APP_VERSION = process.env.TOOLBOX_NAS_VERSION ?? fromPackageJson()
export const USER_AGENT = `${APP_NAME}/${APP_VERSION} (+${REPO_URL})`
