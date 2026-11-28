import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { ApiError, badRequest, notFound, unauthorized, toApiError } from '../dist/errors.js'

describe('api errors', () => {
  it('carries a status and a stable code', () => {
    const e = badRequest('Watchlist must list at least one coin', 'WATCHLIST_EMPTY')
    assert.equal(e.status, 400)
    assert.equal(e.code, 'WATCHLIST_EMPTY')
    assert.ok(e instanceof ApiError)
  })
  it('maps unknown causes to 500 without leaking the cause message', () => {
    const e = toApiError(new Error('connect ECONNREFUSED 127.0.0.1:1433'))
    assert.equal(e.status, 500)
    assert.equal(e.code, 'INTERNAL')
    assert.equal(e.message, 'Internal error')
  })
  it('keeps a thrown ApiError intact', () => {
    const original = notFound('No coin with id "btc-2"')
    assert.equal(toApiError(original), original)
  })
  it('flags auth failures as 401', () => {
    assert.equal(unauthorized().status, 401)
  })
})
