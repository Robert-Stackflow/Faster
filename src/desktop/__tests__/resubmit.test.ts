import { afterEach, describe, expect, it, vi } from 'vitest'
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks'
import type { Aria2Task } from '@shared/types'
import { resubmitTask } from '../resubmit'

const task: Aria2Task = {
  gid: 'original',
  status: 'complete',
  dir: 'D:/Downloads',
  totalLength: '1',
  completedLength: '1',
  uploadLength: '0',
  downloadSpeed: '0',
  uploadSpeed: '0',
  connections: '0',
  files: [
    {
      index: '1',
      path: 'D:/Downloads/example.zip',
      length: '1',
      completedLength: '1',
      selected: 'true',
      uris: [{ uri: 'https://example.test/example.zip', status: 'used' }],
    },
  ],
}

function fixture() {
  mockIPC((command) => {
    if (command === 'plugin:path|dirname') return 'D:/Downloads'
    if (command === 'plugin:path|basename') return 'example.zip'
  })
  const api = {
    addUriAtomic: vi.fn().mockResolvedValue('new-task'),
    fetchTaskItem: vi.fn().mockResolvedValue({ ...task, gid: 'new-task', status: 'waiting' }),
    getOption: vi.fn().mockResolvedValue({
      pause: 'true',
      'pause-metadata': 'true',
      'media-pause-after-probe': 'true',
      'user-agent': 'Saved Download Agent',
      gid: 'original',
    }),
    removeTask: vi.fn(),
    removeTaskRecord: vi.fn(),
  }
  return { api, history: { removeRecord: vi.fn() } }
}

afterEach(clearMocks)

describe('re-download', () => {
  it('submits an unpaused task with fresh output and preserves both old records', async () => {
    const { api, history } = fixture()
    expect(await resubmitTask(task, 'redownload', api, history)).toEqual(['new-task'])
    const [request] = api.addUriAtomic.mock.calls[0]
    expect(request.options).toMatchObject({
      pause: 'false',
      mediaPauseAfterProbe: 'false',
      allowOverwrite: 'false',
      autoFileRenaming: 'true',
      continue: 'false',
      out: 'example.zip',
      userAgent: 'Saved Download Agent',
    })
    expect(request.options).not.toHaveProperty('pauseMetadata')
    expect(request.options).not.toHaveProperty('gid')
    expect(api.removeTaskRecord).not.toHaveBeenCalled()
    expect(history.removeRecord).not.toHaveBeenCalled()
  })

  it('leaves the original record available when submission fails', async () => {
    const { api, history } = fixture()
    api.addUriAtomic.mockRejectedValue(new Error('Source unavailable'))
    await expect(resubmitTask(task, 'redownload', api, history)).rejects.toThrow('Source unavailable')
    expect(api.removeTaskRecord).not.toHaveBeenCalled()
    expect(history.removeRecord).not.toHaveBeenCalled()
  })
})
