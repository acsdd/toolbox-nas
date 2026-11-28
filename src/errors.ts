/** HTTP error taxonomy: client mistakes are 4xx with a machine-readable code. */

/**
 * Messages we are willing to show a client: short, printable, no quotes or
 * control characters. Anything else (stack fragments, driver errors) becomes
 * a generic 500.
 */
const SAFE = /^[A-Za-z0-9 .,:;!?()[\]<>#%'“”—–/+=_-]{1,200}$/

/**
 * ASCII-clean but still internal failure signatures. The SAFE class alone
 * would happily leak "connect ECONNREFUSED 127.0.0.1:1433", so these are
 * rejected before the SAFE check.
 */
const LEAK = /\b(ECONNREFUSED|ENOTFOUND|ECONNRESET|EAI_AGAIN|ETIMEDOUT|EACCES|EADDRINUSE|EPERM|getaddrinfo|errno|syscall|SQL|ODBC|Tcp\(|Provider)\b|:\d{2,5}\b/i

export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message)
    this.name = 'ApiError'
  }
}

export const badRequest = (message: string, code = 'VALIDATION') => new ApiError(400, code, message)
export const unauthorized = (message = 'Access token required', code = 'UNAUTHORIZED') => new ApiError(401, code, message)
export const tooMany = (message = 'Too many failed attempts, retry shortly') => new ApiError(429, 'RATE_LIMITED', message)
export const notFound = (message = 'Not found') => new ApiError(404, 'NOT_FOUND', message)
export const conflict = (message: string, code = 'CONFLICT') => new ApiError(409, code, message)

/** Only messages we wrote are safe to show; anything else becomes a generic 500. */
export function toApiError(cause: unknown): ApiError {
  if (cause instanceof ApiError) return cause
  if (cause instanceof Error && !LEAK.test(cause.message) && SAFE.test(cause.message)) {
    return new ApiError(400, 'VALIDATION', cause.message)
  }
  return new ApiError(500, 'INTERNAL', 'Internal error')
}

export function errorBody(error: ApiError) {
  return { error: { code: error.code, message: error.message, status: error.status } }
}
