import { afterEach, expect, it, vi } from 'vitest'
import { readConfig } from '../native'

const store = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn(), save: vi.fn() }))
vi.mock('@tauri-apps/plugin-store', () => ({ load: async () => store }))
vi.mock('@tauri-apps/api/path', () => ({ downloadDir: async () => 'D:/Downloads' }))

afterEach(() => {
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

it('persists first-run secrets before the engine or a second WebView reads them', async () => {
  vi.stubGlobal('navigator', { locks: { request: (_name: string, action: () => Promise<unknown>) => action() } })
  store.get.mockResolvedValue(null)
  const first = await readConfig()
  expect(first.rpcSecret).toBeTruthy()
  expect(first.extensionApiSecret).toBeTruthy()
  expect(store.set).toHaveBeenCalledWith('preferences', first)
  expect(store.save).toHaveBeenCalledOnce()
  store.get.mockResolvedValue(first)
  expect(await readConfig()).toEqual(first)
  expect(store.save).toHaveBeenCalledOnce()
})
