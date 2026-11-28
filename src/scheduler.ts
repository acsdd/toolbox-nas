/**
 * The one timer in the daemon.
 *
 * A single chained setTimeout — never setInterval — so a slow check cannot pile
 * up: the next pass is armed only after the previous one has finished. Failures
 * back off exponentially up to MAX_BACKOFF_MS, and every armed timer is unref'd
 * so a pending check can never hold the process open.
 */
import type { MailNotice } from '@toolbox/widgets'
import type { NotifyResult } from './notify.js'

export interface CheckOutcome {
  notices: MailNotice[]
  error: string | null
  snapshot?: Record<string, unknown>
}

export interface SchedulerOptions {
  check: () => Promise<CheckOutcome>
  onNotice?: (notice: MailNotice) => Promise<NotifyResult>
  minIntervalMs?: number
  maxBackoffMs?: number
}

export interface SchedulerStatus {
  running: boolean
  intervalMs: number
  nextDelayMs: number
  runs: number
  lastRunUtc: string | null
  lastError: string | null
  consecutiveFailures: number
}

export interface NoticeOutcome {
  notice: MailNotice
  results: NotifyResult[]
  at: string
}

/** Outcomes are remembered newest-first and bounded, so memory stays flat. */
export const HISTORY_LIMIT = 50
export const DEFAULT_MIN_INTERVAL_MS = 30_000
/** 15 minutes, per the plan: a dead endpoint must not poll faster than this. */
export const MAX_BACKOFF_MS = 900_000

export function createScheduler(options: SchedulerOptions) {
  const minInterval = options.minIntervalMs ?? DEFAULT_MIN_INTERVAL_MS
  const maxBackoff = options.maxBackoffMs ?? MAX_BACKOFF_MS
  let timer: ReturnType<typeof setTimeout> | null = null
  let running = false
  let busy = false
  let intervalMs = minInterval
  let nextDelay = minInterval
  let runs = 0
  let lastRunUtc: string | null = null
  let lastError: string | null = null
  let failures = 0
  const history: NoticeOutcome[] = []

  function clearTimer() {
    if (timer) clearTimeout(timer)
    timer = null
  }

  async function perform(): Promise<void> {
    const outcome = await options.check()
    runs += 1
    lastRunUtc = new Date().toISOString()
    lastError = outcome.error
    failures = outcome.error ? failures + 1 : 0
    for (const notice of outcome.notices) {
      const results: NotifyResult[] = options.onNotice ? [await options.onNotice(notice)] : []
      history.unshift({ notice, results, at: new Date().toISOString() })
      if (history.length > HISTORY_LIMIT) history.pop()
    }
  }

  /** Runs the check unless one is already in flight. Never throws: check owns its errors. */
  async function runOnce(): Promise<boolean> {
    if (busy) return false
    busy = true
    try {
      await perform()
      return true
    } finally {
      busy = false
    }
  }

  function arm() {
    nextDelay = failures > 0 ? Math.min(maxBackoff, intervalMs * 2 ** Math.min(failures, 5)) : intervalMs
    clearTimer()
    timer = setTimeout(() => void tick(), nextDelay)
    timer.unref()
  }

  async function tick() {
    clearTimer()
    if (!running) return
    await runOnce()
    // Stop may have been pressed while the check was in flight.
    if (running) arm()
  }

  return {
    start(everyMs?: number) {
      intervalMs = Math.max(minInterval, Number(everyMs) || minInterval)
      if (running) return
      running = true
      void tick()
    },
    stop() {
      running = false
      clearTimer()
    },
    /** Manual run: executes at once and restarts the wait from now. */
    async runNow() {
      clearTimer()
      await runOnce()
      if (running) arm()
    },
    status(): SchedulerStatus {
      return { running, intervalMs, nextDelayMs: nextDelay, runs, lastRunUtc, lastError, consecutiveFailures: failures }
    },
    /** What the next wait would be for a given base interval — pure, for reporting. */
    nextDelayMs(base: number) {
      return failures > 0 ? Math.min(maxBackoff, base * 2 ** Math.min(failures, 5)) : base
    },
    recent(limit = 20) {
      return history.slice(0, Math.max(1, Math.min(limit, HISTORY_LIMIT)))
    }
  }
}

export type Scheduler = ReturnType<typeof createScheduler>
