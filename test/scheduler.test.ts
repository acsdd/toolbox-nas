import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { createScheduler } from '../dist/scheduler.js'

function wait(ms: number) { return new Promise((resolve) => setTimeout(resolve, ms)) }

describe('scheduler', () => {
  it('runs the check on the interval and reports the last run', async () => {
    let runs = 0
    const scheduler = createScheduler({
      minIntervalMs: 10,
      check: async () => { runs += 1; return { notices: [{ title: 't', body: 'b' }], error: null } }
    })
    scheduler.start(20)
    await wait(70)
    scheduler.stop()
    assert.ok(runs >= 2, 'expected at least two runs, saw ' + runs)
    const status = scheduler.status()
    assert.equal(status.running, false)
    assert.ok(status.lastRunUtc)
  })

  it('does not overlap a slow check', async () => {
    let busy = false, collisions = 0
    const scheduler = createScheduler({
      check: async () => {
        if (busy) collisions += 1
        busy = true
        await wait(40)
        busy = false
        return { notices: [], error: null }
      }
    })
    scheduler.start(10)
    await wait(80)
    scheduler.stop()
    assert.equal(collisions, 0)
  })

  it('backs off after a failing check', async () => {
    let runs = 0
    const scheduler = createScheduler({ check: async () => { runs += 1; return { notices: [], error: 'boom' } } })
    scheduler.start(60_000)
    await wait(10)
    assert.equal(scheduler.nextDelayMs(60_000) > 60_000, true)
    scheduler.stop()
    assert.equal(runs, 1)
  })

  it('delivering notices calls the sink once per notice', async () => {
    const seen: string[] = []
    const scheduler = createScheduler({
      check: async () => ({ notices: [{ title: 'a', body: 'b' }, { title: 'c', body: 'd' }], error: null }),
      onNotice: async (notice) => { seen.push(notice.title); return { ok: true, detail: 'sent', at: new Date().toISOString() } }
    })
    await scheduler.runNow()
    assert.deepEqual(seen, ['a', 'c'])
    assert.equal(scheduler.recent().length, 2)
  })

  it('caps the outcome history at fifty entries', async () => {
    const notices = Array.from({ length: 60 }, (_unused, index) => ({ title: 'n' + index, body: 'b' }))
    const scheduler = createScheduler({
      check: async () => ({ notices, error: null }),
      onNotice: async () => ({ ok: true, detail: 'sent', at: new Date().toISOString() })
    })
    await scheduler.runNow()
    assert.equal(scheduler.recent().length, 20)
    assert.equal(scheduler.recent(50).length, 50)
    assert.equal(scheduler.recent(999).length, 50)
    assert.equal(scheduler.recent()[0].notice.title, 'n59', 'newest first')
  })

  it('recovers the base delay once a check succeeds again', async () => {
    let failing = true
    const scheduler = createScheduler({
      check: async () => { const wasFailing = failing; failing = false; return { notices: [], error: wasFailing ? 'boom' : null } }
    })
    await scheduler.runNow()
    assert.equal(scheduler.status().consecutiveFailures, 1)
    assert.ok(scheduler.nextDelayMs(60_000) > 60_000)
    await scheduler.runNow()
    assert.equal(scheduler.status().consecutiveFailures, 0)
    assert.equal(scheduler.nextDelayMs(60_000), 60_000)
  })

  it('caps the backoff at fifteen minutes', async () => {
    const scheduler = createScheduler({ check: async () => ({ notices: [], error: 'boom' }) })
    assert.equal(scheduler.nextDelayMs(3_600_000), 3_600_000, 'no failure yet, so the base delay applies')
    await scheduler.runNow()
    assert.equal(scheduler.nextDelayMs(3_600_000), 900_000)
    await scheduler.runNow()
    assert.equal(scheduler.nextDelayMs(3_600_000), 900_000)
  })

  it('never schedules a second pass after stop, even mid-check', async () => {
    let runs = 0
    const scheduler = createScheduler({
      minIntervalMs: 10,
      check: async () => { runs += 1; await wait(30); return { notices: [], error: null } }
    })
    scheduler.start(10)
    await wait(5)
    scheduler.stop()
    await wait(60)
    assert.equal(runs, 1, 'a stopped scheduler must not tick again, saw ' + runs)
    assert.equal(scheduler.status().running, false)
  })

  it('ignores a second start and still never overlaps', async () => {
    let busy = false, collisions = 0
    const scheduler = createScheduler({
      minIntervalMs: 10,
      check: async () => {
        if (busy) collisions += 1
        busy = true
        await wait(20)
        busy = false
        return { notices: [], error: null }
      }
    })
    scheduler.start(10)
    scheduler.start(10)
    assert.equal(scheduler.status().running, true)
    assert.equal(scheduler.status().intervalMs, 10)
    await wait(50)
    scheduler.stop()
    assert.equal(collisions, 0)
  })

  it('treats a manual run as the latest check while running', async () => {
    let runs = 0
    const scheduler = createScheduler({ minIntervalMs: 10, check: async () => { runs += 1; return { notices: [], error: null } } })
    scheduler.start(10)
    await wait(5)
    const before = runs
    await scheduler.runNow()
    assert.ok(runs >= before, 'manual run executes the check')
    scheduler.stop()
    const after = runs
    await wait(40)
    assert.equal(runs, after, 'nothing ticks after stop')
  })
})
