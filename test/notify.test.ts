import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { deliver, fanOut, webhookPayload } from '../dist/notify.js'

describe('notifier', () => {
  it('builds a payload that carries the notice and never a credential', () => {
    const payload = webhookPayload({ title: '2 new messages in Gmail', body: '4 unread — a@example.com — Invoice' })
    assert.equal(payload.app, 'toolbox-nas')
    assert.equal(payload.source, 'gmail-announcer')
    assert.equal(payload.title, '2 new messages in Gmail')
    assert.equal(typeof payload.at, 'string')
    assert.ok(!JSON.stringify(payload).includes('password'))
  })
  it('reports a failed webhook without throwing', async () => {
    const result = await deliver({ kind: 'webhook', url: 'http://127.0.0.1:9/hook' }, { title: 't', body: 'b' }, { fetchImpl: async () => { throw new Error('boom') } })
    assert.equal(result.ok, false)
    assert.match(result.detail, /boom/)
  })
  it('requires an http(s) url', async () => {
    const result = await deliver({ kind: 'webhook', url: 'ftp://x' } as never, { title: 't', body: 'b' }, { fetchImpl: async () => new Response() })
    assert.equal(result.ok, false)
    assert.match(result.detail, /http/)
  })
  it('marks a 2xx response as delivered', async () => {
    const result = await deliver({ kind: 'webhook', url: 'http://127.0.0.1:8080/hook' }, { title: 't', body: 'b' }, { fetchImpl: async () => new Response('ok', { status: 202 }) })
    assert.equal(result.ok, true)
  })
  it('marks a non-2xx response as failed', async () => {
    const result = await deliver({ kind: 'webhook', url: 'http://127.0.0.1:8080/hook' }, { title: 't', body: 'b' }, { fetchImpl: async () => new Response('nope', { status: 503 }) })
    assert.equal(result.ok, false)
    assert.match(result.detail, /503/)
  })
  it('posts the payload as json with a bounded timeout', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = []
    const result = await deliver({ kind: 'webhook', url: 'http://127.0.0.1:8080/hook' }, { title: 't', body: 'b' }, {
      timeoutMs: 50,
      fetchImpl: async (url, init) => { calls.push({ url: String(url), init: init ?? {} }); return new Response('{"ok":true}', { status: 200 }) }
    })
    assert.equal(result.ok, true)
    assert.equal(calls.length, 1)
    assert.equal(calls[0].init.method, 'POST')
    assert.equal(calls[0].url, 'http://127.0.0.1:8080/hook')
    assert.equal(JSON.parse(String(calls[0].init.body)).title, 't')
    assert.ok(calls[0].init.signal, 'the request must be abortable')
  })
  it('gives up on a hung endpoint instead of waiting forever', async () => {
    const result = await deliver({ kind: 'webhook', url: 'http://127.0.0.1:8080/hook' }, { title: 't', body: 'b' }, {
      timeoutMs: 20,
      fetchImpl: (_url, init) => new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(Object.assign(new Error('The operation was aborted.'), { name: 'TimeoutError' })))
      })
    })
    assert.equal(result.ok, false)
    assert.match(result.detail, /abort/i)
  })
  it('never echoes credentials embedded in the target url', async () => {
    const result = await deliver({ kind: 'webhook', url: 'https://alice:s3cr3t@example.invalid/hook' }, { title: 't', body: 'b' }, {
      fetchImpl: async (url) => { throw new Error('connect failed for ' + url) }
    })
    assert.equal(result.ok, false)
    assert.ok(!result.detail.includes('s3cr3t'), 'detail leaked the credential: ' + result.detail)
  })
  it('fans out to every target and keeps per-target results', async () => {
    const results = await fanOut(
      [{ kind: 'webhook', url: 'http://127.0.0.1:8080/a' }, { kind: 'webhook', url: 'http://127.0.0.1:8080/b' }],
      { title: 't', body: 'b' },
      { fetchImpl: async (url) => (String(url).endsWith('/a') ? new Response('ok', { status: 200 }) : new Response('bad', { status: 500 })) }
    )
    assert.equal(results.length, 2)
    assert.deepEqual(results.map((r) => r.ok), [true, false])
  })
  it('returns an empty list when no target is configured', async () => {
    assert.deepEqual(await fanOut([], { title: 't', body: 'b' }, { fetchImpl: async () => new Response('ok') }), [])
  })
})
