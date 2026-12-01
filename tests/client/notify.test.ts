import { describe, expect, it, vi } from 'vitest'
import { requestNotificationPermission, startNotifications, wantsNotification } from '../../src/client/notify.ts'

describe('wantsNotification', () => {
  it('follows Claude-style levels', () => {
    const cases = [
      ['all', 'main', false, true], ['all', 'thread', false, true], ['all', 'thread', true, true],
      ['attention', 'main', false, true], ['attention', 'thread', false, false], ['attention', 'thread', true, true],
      ['waiting', 'main', false, false], ['waiting', 'main', true, true], ['waiting', 'thread', false, false], ['waiting', 'thread', true, true],
      ['none', 'main', false, false], ['none', 'thread', true, false],
    ] as const
    for (const [level, kind, waiting, expected] of cases) expect(wantsNotification(level, kind, waiting)).toBe(expected)
  })
})

it('requests notification permission only from the enable action', async () => {
  vi.useFakeTimers()
  const requestPermission = vi.fn(async () => 'granted')
  const delivery = vi.fn()
  vi.stubGlobal('Notification', Object.assign(delivery, { permission: 'default', requestPermission }))
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  let running = true
  let listener = () => {}
  const stop = startNotifications({
    status: {
      getSnapshot: () => new Map([['session-1', { running }]]),
      subscribe: (next) => { listener = next; return () => {} },
    },
    openSession: () => {},
    openThread: () => {},
    t: (key) => key,
  })
  try {
    running = false
    listener()
    await vi.advanceTimersByTimeAsync(650)
    expect(requestPermission).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
    expect(delivery).not.toHaveBeenCalled()
    requestNotificationPermission('none')
    expect(requestPermission).not.toHaveBeenCalled()
    requestNotificationPermission('attention')
    expect(requestPermission).toHaveBeenCalledOnce()
  } finally {
    stop()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  }
})
