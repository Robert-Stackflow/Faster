import { beforeEach, describe, expect, it, vi } from 'vitest'
import { invoke, observe } from '../native'
import { downloadAppUpdate } from '../updateDownload'

vi.mock('../native', () => ({ invoke: vi.fn(), observe: vi.fn() }))

describe('downloadAppUpdate', () => {
  beforeEach(() => vi.resetAllMocks())

  it('waits for the listener and reports progress with or without the package size', async () => {
    let ready = () => {}
    let send = (_event: unknown) => {}
    vi.mocked(observe).mockImplementation(
      (event, receive) =>
        new Promise((resolve) => {
          expect(event).toBe('update-progress')
          send = receive
          ready = resolve
        }),
    )
    vi.mocked(invoke).mockImplementation(async () => {
      send({ event: 'Progress', data: { downloaded: 20 } })
      send({ event: 'Started', data: { content_length: 100 } })
      send({ event: 'Progress', data: { downloaded: 60 } })
      send({ event: 'Progress', data: { downloaded: 5 } })
      send({ event: 'Finished' })
      return undefined
    })
    const report = vi.fn()
    const download = downloadAppUpdate('5.0.0', report)
    expect(invoke).not.toHaveBeenCalled()
    ready()
    await download

    expect(invoke).toHaveBeenCalledWith('download_update', { version: '5.0.0' })
    expect(report.mock.calls).toEqual([
      [{ downloaded: 20, total: undefined }],
      [{ downloaded: 20, total: 100 }],
      [{ downloaded: 60, total: 100 }],
      [{ downloaded: 5, total: 100 }],
    ])
    send({ event: 'Progress', data: { downloaded: 100 } })
    expect(report).toHaveBeenCalledTimes(4)
  })

  it('cleans up the listener when the download fails', async () => {
    vi.mocked(observe).mockResolvedValue(undefined)
    vi.mocked(invoke).mockRejectedValue(new Error('Download failed'))
    await expect(downloadAppUpdate('5.0.0', vi.fn())).rejects.toThrow('Download failed')
    expect(vi.mocked(observe).mock.calls[0]?.[2].aborted).toBe(true)
  })
})
