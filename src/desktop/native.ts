import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { downloadDir } from '@tauri-apps/api/path'
import { load } from '@tauri-apps/plugin-store'
import { filterHotReloadableKeys, formatOptionsForEngine } from '@shared/utils/config'
import { mediaPercent } from '@shared/utils/media'
import { resubmitTask, type TaskResubmissionMode } from './resubmit'
import { DEFAULT_APP_CONFIG } from '@shared/constants'
import { buildSystemConfigFromAppConfig } from '@shared/utils/systemConfig'
import { hydrateAppConfig } from '@shared/utils/configHydration'
import type { AppConfig, Aria2Task, ExternalDownloadInput, FileDeletionMode, TaskSnapshot } from '@shared/types'

export type EngineState = { phase: string; failure?: { message: string } | null; error?: string }
export type AddInputs = {
  inputs?: ExternalDownloadInput[]
  links?: string[]
  clipboardTexts?: string[]
  items?: { kind: string; source: string; payload?: string }[]
  manual?: boolean
}
export type AddSource =
  | { kind: 'uri'; uri: string; context?: ExternalDownloadInput }
  | { kind: 'torrent'; path: string; payload?: string; context?: ExternalDownloadInput }
  | { kind: 'metalink'; path: string }

export function metadataSource(path: string): Extract<AddSource, { path: string }> {
  return { kind: /\.meta4$/i.test(path) ? 'metalink' : 'torrent', path }
}

export const commands = {
  refresh: () => invoke<TaskSnapshot>('tasks_refresh'),
  details: (gid: string) => invoke<Aria2Task>('aria2_fetch_task_item', { gid }),
  peers: (gid: string) => invoke<Aria2Task>('aria2_fetch_task_item_with_peers', { gid }),
  getOption: (gid: string) => invoke<Record<string, string>>('aria2_get_option', { gid }),
  removeRecord: (gid: string) => invoke('aria2_remove_download_result', { gid }),
  purgeRecords: () => invoke('aria2_purge_task_records'),
  fileStates: (gids: string[]) => invoke<Record<string, string>>('task_file_states', { gids }),
  pause: (gid: string) => invoke('aria2_force_pause', { gid }),
  resume: (gid: string) => invoke('aria2_unpause', { gid }),
  remove: (gid: string, deleteMode: FileDeletionMode | null = null) => invoke('aria2_delete_task', { gid, deleteMode }),
  done: (gid: string) => invoke('aria2_finish_sharing', { gid }),
  finishMedia: (gid: string) => invoke('aria2_finish_media', { gid }),
  pauseAll: () => invoke('aria2_force_pause_all'),
  resumeAll: () => invoke('aria2_resume_eligible'),
  showInFolder: (path: string) => invoke('show_item_in_dir', { path }),
  openPath: (path: string) => invoke('open_path_normalized', { path }),
  replaceSource: (gid: string, uri: string, captureId?: string) =>
    invoke<boolean>('aria2_replace_uri', { gid, uri, captureId }),
}

export function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

export async function copyTaskLink(text: string) {
  await invoke('clipboard_copy_link', { text })
}

export function taskName(task: Aria2Task) {
  return (
    task.bittorrent?.info?.name ||
    task.files
      .find((file) => file.path)
      ?.path.split(/[\\/]/)
      .pop() ||
    task.gid
  )
}

export function bytes(value: string | number, iec = false) {
  const number = Number(value) || 0
  const scale = iec ? 1024 : 1000
  const level = Math.min(4, Math.max(0, Math.floor(Math.log(Math.max(number, 1)) / Math.log(scale))))
  const units = iec ? ['B', 'KiB', 'MiB', 'GiB', 'TiB'] : ['B', 'KB', 'MB', 'GB', 'TB']
  return `${new Intl.NumberFormat(undefined, { maximumFractionDigits: level ? 1 : 0 }).format(number / scale ** level)} ${units[level]}`
}

export function progress(task: Aria2Task) {
  if (task.status === 'complete') return 100
  if (task.media) return mediaPercent(task) ?? 0
  const total = Number(task.totalLength)
  return total > 0 ? Math.max(0, Math.min(100, (Number(task.completedLength) / total) * 100)) : 0
}

export async function retryDownload(task: Aria2Task, mode: TaskResubmissionMode): Promise<string[]> {
  if (task.media && mode === 'retry') {
    await invoke('aria2_retry_media', { gid: task.gid, options: {} })
    return [task.gid]
  }
  return resubmitTask(
    task,
    mode,
    {
      addUriAtomic: ({ uris, options }) =>
        invoke<string>('aria2_add_uri', { uris, options: formatOptionsForEngine(options) }),
      fetchTaskItem: ({ gid }) => commands.details(gid),
      getOption: ({ gid }) => commands.getOption(gid),
      removeTask: ({ gid }) => invoke<string>('aria2_force_remove', { gid }),
      removeTaskRecord: ({ gid }) => invoke<string>('aria2_remove_download_result', { gid }),
    },
    { removeRecord: (gid) => invoke<void>('history_remove_record', { gid }) },
  )
}

export function remaining(task: Aria2Task) {
  const speed = Number(task.downloadSpeed)
  const size = Number(task.totalLength) - Number(task.completedLength)
  if (speed <= 0 || size <= 0) return '—'
  const seconds = Math.ceil(size / speed)
  if (seconds < 60) return `${seconds}s`
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ${seconds % 60}s`
  return `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`
}

const preferencesLock = 'faster-initialize-preferences'

export async function readConfig(): Promise<AppConfig> {
  // All WebViews share the preferences store. Persist first-run secrets before
  // returning them to an engine caller or another window.
  return navigator.locks.request(preferencesLock, async () => {
    const store = await load('config.json')
    const saved = await store.get<Partial<AppConfig>>('preferences')
    const { config, repairs } = hydrateAppConfig(saved ?? {})
    if (!config.dir) config.dir = await downloadDir()
    if (!saved || !saved.dir || repairs.length) {
      await store.set('preferences', config)
      await store.save()
    }
    return config
  })
}

const scheduledEngineKeys = new Set([
  'bt-tracker',
  'max-overall-download-limit',
  'max-overall-upload-limit',
  'max-download-limit',
  'max-upload-limit',
])

export function persistPreferencePatch(patch: Partial<Pick<AppConfig, 'taskManualOrder' | 'removeFilesByDefault'>>) {
  return navigator.locks.request(preferencesLock, async () => {
    const store = await load('config.json')
    const current = await store.get<Partial<AppConfig>>('preferences')
    await store.set('preferences', { ...current, ...patch })
    await store.save()
  })
}

export async function saveConfig(config: AppConfig, onPreferencesSaved?: () => void) {
  const [preferences, system] = await Promise.all([load('config.json'), load('system.json')])
  const options = buildSystemConfigFromAppConfig(config)
  await navigator.locks.request(preferencesLock, async () => {
    await preferences.set('preferences', config)
    await preferences.save()
  })
  onPreferencesSaved?.()
  await invoke('replace_system_config', { config: { ...Object.fromEntries(await system.entries()), ...options } })
  await invoke('refresh_runtime_config')
  const state = await invoke<EngineState>('engine_supervisor_state')
  if (state.phase === 'running') {
    const hotOptions = Object.fromEntries(
      Object.entries(filterHotReloadableKeys(options)).filter(([key]) => !scheduledEngineKeys.has(key)),
    )
    await invoke('aria2_change_global_option', { options: hotOptions })
  }
}

export async function ensureEngine(config: AppConfig) {
  const state = await invoke<EngineState>('engine_supervisor_state')
  if (state.phase === 'running') return state
  const system = await load('system.json')
  const current = Object.fromEntries(await system.entries())
  await invoke('replace_system_config', {
    config: {
      ...current,
      ...buildSystemConfigFromAppConfig(config),
      dir: config.dir,
      'rpc-listen-port': String(config.rpcListenPort || DEFAULT_APP_CONFIG.rpcListenPort),
      'rpc-secret': config.rpcSecret,
    },
  })
  return invoke<EngineState>('engine_ensure_running', { cause: 'startup' })
}

export function fromInputs(batch: AddInputs): AddSource[] {
  return [
    ...(batch.inputs ?? []).map((context): AddSource => {
      const uri = context.finalUrl || context.url
      return context.openTorrent
        ? { kind: 'torrent', path: context.filename || uri, context }
        : { kind: 'uri', uri, context }
    }),
    ...(batch.links ?? []).map(
      (value): AddSource =>
        !/^[a-z][a-z0-9+.-]*:\/\//i.test(value) && /\.(?:torrent|meta4)$/i.test(value)
          ? metadataSource(value)
          : { kind: 'uri', uri: value },
    ),
    ...(batch.items ?? []).map(
      (item): AddSource =>
        item.kind === 'torrent' || item.kind === 'torrent-file'
          ? { kind: 'torrent', path: item.source, payload: item.payload }
          : { kind: 'uri', uri: item.source },
    ),
  ]
}

export async function observe<T>(event: string, receive: (payload: T) => void, signal: AbortSignal) {
  const unsubscribe = await listen<T>(event, ({ payload }) => receive(payload))
  if (signal.aborted) unsubscribe()
  else signal.addEventListener('abort', unsubscribe, { once: true })
}

export { invoke }
