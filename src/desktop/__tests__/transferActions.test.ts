import { describe, expect, it } from 'vitest'
import { transferActionSettled, waitingForConnection } from '../transferActions'

describe('pause and resume feedback', () => {
  it('waits for the requested transition, including a resume into the queue', () => {
    expect(transferActionSettled('pause', 'active')).toBe(false)
    expect(transferActionSettled('pause', 'paused')).toBe(true)
    expect(transferActionSettled('resume', 'paused')).toBe(false)
    expect(transferActionSettled('resume', 'waiting')).toBe(true)
    expect(transferActionSettled('resume', 'active')).toBe(true)
    expect(transferActionSettled('pause', 'error')).toBe(true)
    expect(transferActionSettled('resume', 'complete')).toBe(true)
  })

  it('shows a connection wait only when a direct transfer has no connections or data rate', () => {
    const task = { status: 'active', connections: '0', downloadSpeed: '0' } as const
    expect(waitingForConnection(task)).toBe(true)
    expect(waitingForConnection({ ...task, connections: '1' })).toBe(false)
    expect(waitingForConnection({ ...task, downloadSpeed: '1024' })).toBe(false)
    expect(waitingForConnection({ ...task, status: 'paused' })).toBe(false)
    expect(waitingForConnection({ ...task, verifyIntegrityPending: 'true' })).toBe(false)
  })
})
