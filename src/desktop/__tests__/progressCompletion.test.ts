import { describe, expect, it, vi } from 'vitest'
import { trackProgressCompletion } from '../progressCompletion'

describe('progress window completion', () => {
  it('waits for every download in a batch without polling finished tasks again', async () => {
    const check = trackProgressCompletion(['first', 'second'])
    const { signal } = new AbortController()
    let secondFinished = false
    const read = vi.fn(async (gid: string) => ({ finished: gid === 'first' || secondFinished }))

    await expect(check(read, signal)).resolves.toBe(false)
    secondFinished = true
    await expect(check(read, signal)).resolves.toBe(true)
    expect(read.mock.calls).toEqual([['first'], ['second'], ['second']])
  })

  it('waits for the downloads created by a completed metadata task', async () => {
    const check = trackProgressCompletion(['metadata'])
    const { signal } = new AbortController()
    const read = async (gid: string) =>
      gid === 'metadata' ? { finished: true, followedBy: ['download'] } : { finished: false }

    await expect(check(read, signal)).resolves.toBe(false)
    await expect(check(async () => ({ finished: true }), signal)).resolves.toBe(true)
  })

  it('ignores completion after the window or its task list has changed', async () => {
    const controller = new AbortController()
    const check = trackProgressCompletion(['task'])
    await expect(
      check(async () => {
        controller.abort()
        return { finished: true }
      }, controller.signal),
    ).resolves.toBe(false)
  })
})
