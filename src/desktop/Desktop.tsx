import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import {
  TableMarkup,
  Segmented,
  FloatingActionBar,
  ShellHeader,
  Divider,
  Placeholder,
  Badge,
  Button,
  Checkbox,
  Dialog,
  IconButton,
  Input,
  Pagination,
  Progress,
  SearchField,
  UIProvider,
  ToastProvider,
  createToaster,
  ThemeProvider,
  appearanceDefaults,
} from '@robert-stackflow/oneui'
import {
  ArrowDown,
  ListChecks,
  SlidersHorizontal,
  FolderOpen,
  FileText,
  Trash2,
  FolderInput,
  Pencil,
  Copy,
  ExternalLink,
  Music2,
  ListTree,
  Search,
  Check,
  Gauge,
  ArrowUp,
  Info,
  Minus,
  Pause,
  Play,
  Plus,
  Puzzle,
  RefreshCw,
  Settings2,
  Square,
  X,
} from 'lucide-react'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow'
import { openUrl } from '@tauri-apps/plugin-opener'
import { readText, writeText } from '@tauri-apps/plugin-clipboard-manager'
import { normalizeUriLine } from '@shared/utils/batchHelpers'
import { validSource } from './downloadSources'
import { detectResource } from '@shared/utils/resource'
import { open } from '@tauri-apps/plugin-dialog'
import { FileLocation, canMoveDownload } from './FileLocation'
import { ProductDialog } from './ProductDialog'
import { QueueMenu } from './QueueMenu'
import { FileMark, fileTypeLabel, TransferStrip } from './TransferStrip'
import { getVersion } from '@tauri-apps/api/app'
import { checkTaskIsSharing, getTaskSharingKind, resolveOpenTarget } from '@shared/utils/task'
import { applyManualOrder, stepManualOrder } from '@/composables/useTaskSort'
import { mergeHistoryIntoTasks } from '@/composables/useTaskLifecycle'
import type { AppConfig, Aria2Task, HistoryRecord, TaskSnapshot } from '@shared/types'
import {
  bytes,
  commands,
  ensureEngine,
  errorText,
  invoke,
  observe,
  progress,
  persistPreferencePatch,
  saveConfig,
  remaining,
  retryDownload,
  taskName,
  type EngineState,
  type AddInputs,
} from './native'
import { DownloadForm } from './DownloadForm'
import { TaskDetails } from './TaskDetails'
import { canOpenTaskContent, dragTaskContent } from './taskContent'

const Settings = lazy(() => import('./Settings').then((module) => ({ default: module.Settings })))

const PRODUCT = 'Faster'
type View = 'all' | 'progress' | 'completed' | 'failed'
type Sort = 'manual' | 'latest' | 'name' | 'size' | 'speed' | 'progress' | 'oldest'
type Props = { config: AppConfig }
const emptySnapshot: TaskSnapshot = {
  tasks: [],
  stat: { numActive: 0, numWaiting: 0, numStopped: 0, numStoppedTotal: 0, downloadSpeed: 0, uploadSpeed: 0 },
}
const scopes = ['all', 'progress', 'completed', 'failed'] as const
function isScope(value: string): value is (typeof scopes)[number] {
  return scopes.some((scope) => scope === value)
}

function matches(task: Aria2Task, view: string) {
  if (view === 'all') return true
  if (view === 'progress') return ['active', 'paused', 'waiting'].includes(task.status)
  if (view === 'completed') return task.status === 'complete'
  return task.status === 'error' || task.status === 'removed'
}

export function Desktop({ config: initialConfig }: Props) {
  const [config, setConfig] = useState(initialConfig)
  const [snapshot, setSnapshot] = useState(emptySnapshot)
  const [engine, setEngine] = useState<EngineState>({ phase: 'starting' })
  const [view, setView] = useState<View>('all')
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<Sort>(() =>
    Object.values(initialConfig.taskManualOrder).some((order) => order.length) ? 'manual' : 'latest',
  )
  const [page, setPage] = useState(1)
  const [panel, setPanel] = useState<'settings' | 'about' | 'extension' | null>(null)
  const [usedSettings, setUsedSettings] = useState(false)
  const [selecting, setSelecting] = useState(false)
  const [detailTab, setDetailTab] = useState('general')
  const [rename, setRename] = useState<Aria2Task | null>(null),
    [newName, setNewName] = useState(''),
    [renameError, setRenameError] = useState(''),
    [renaming, setRenaming] = useState(false)
  function inspect(task: Aria2Task, tab = 'general') {
    setDetailTab(tab)
    setDetail(task)
  }
  function settings(target: 'extension' | null = null) {
    setSettingsTarget(target)
    setUsedSettings(true)
    setPanel('settings')
  }
  const [newDownload, setNewDownload] = useState(false)
  const [closeChoice, setCloseChoice] = useState(false)
  const [detail, setDetail] = useState<Aria2Task | null>(null)
  const [remove, setRemove] = useState<Aria2Task | null>(null)
  const [selection, setSelection] = useState<string[]>([])
  const [history, setHistory] = useState<HistoryRecord[]>([])
  const [fileStates, setFileStates] = useState<Record<string, string>>({})
  const [removeFiles, setRemoveFiles] = useState(false)
  const [confirmation, setConfirmation] = useState<{ title: string; action: () => Promise<unknown> } | null>(null)
  const [notices] = useState(createToaster)
  const [location, setLocation] = useState<Aria2Task | null>(null)
  const [settingsTarget, setSettingsTarget] = useState<'extension' | null>(null)
  const [version, setVersion] = useState('')
  const chinese = (config.locale && config.locale !== 'auto' ? config.locale : navigator.language)
    .toLowerCase()
    .startsWith('zh')
  const t = (english: string, chineseText: string) => (chinese ? chineseText : english)
  const ready = engine.phase === 'running'
  const engineUnavailable = engine.phase === 'failed' || engine.phase === 'stopped'
  const tasks = useMemo(() => mergeHistoryIntoTasks(snapshot.tasks, history), [snapshot.tasks, history])

  const counts = useMemo(
    () => ({
      all: tasks.length,
      progress: tasks.filter((item) => matches(item, 'progress')).length,
      completed: tasks.filter((item) => matches(item, 'completed')).length,
      failed: tasks.filter((item) => matches(item, 'failed')).length,
    }),
    [tasks],
  )
  const filtered = useMemo(() => {
    const term = query.trim().toLocaleLowerCase()
    const list = tasks.filter(
      (task) => matches(task, view) && (!term || taskName(task).toLocaleLowerCase().includes(term)),
    )
    if (sort === 'name') list.sort((a, b) => taskName(a).localeCompare(taskName(b)))
    if (sort === 'size') list.sort((a, b) => Number(b.totalLength) - Number(a.totalLength))
    if (sort === 'speed') list.sort((a, b) => Number(b.downloadSpeed) - Number(a.downloadSpeed))
    if (sort === 'progress') list.sort((a, b) => progress(b) - progress(a))
    if (sort === 'oldest') list.reverse()
    if (sort === 'manual' && isScope(view)) applyManualOrder(list, config.taskManualOrder[view], () => undefined)
    return list
  }, [tasks, view, query, sort, config.taskManualOrder])
  const pageSize = Math.max(1, config.taskPageSize || 20)
  const activePage = Math.min(page, Math.max(1, Math.ceil(filtered.length / pageSize)))
  const pageTasks = filtered.slice((activePage - 1) * pageSize, activePage * pageSize)
  const selected = pageTasks.filter((task) => selection.includes(task.gid))
  const inspectedGids = pageTasks
    .filter((task) => task.status === 'complete')
    .map((task) => task.gid)
    .join(',')
  useEffect(() => {
    if (!inspectedGids) return
    let current = true
    let revision = 0
    const controller = new AbortController()
    const refresh = () => {
      const id = ++revision
      void commands
        .fileStates(inspectedGids.split(','))
        .then((result) => {
          if (current && revision === id) setFileStates(result)
        })
        .catch(() => undefined)
    }
    refresh()
    window.addEventListener('focus', refresh)
    void observe('task-files:changed', refresh, controller.signal).catch(() => undefined)
    return () => {
      current = false
      controller.abort()
      window.removeEventListener('focus', refresh)
    }
  }, [inspectedGids])

  const orderSaving = useRef(false)
  async function moveTask(from: string, offset: -1 | 1) {
    if (orderSaving.current || sort !== 'manual' || query.trim()) return
    const moved = stepManualOrder(filtered, from, offset)
    if (!moved) return
    const taskManualOrder = { ...config.taskManualOrder, [view]: moved.order }
    orderSaving.current = true
    try {
      await persistPreferencePatch({ taskManualOrder })
      setConfig((value) => ({ ...value, taskManualOrder }))
      setPage(Math.floor(moved.index / pageSize) + 1)
    } catch (error) {
      notices.notify(errorText(error), { id: 'action-error', tone: 'error', position: 'bottom-right' })
    } finally {
      orderSaving.current = false
    }
  }

  function updateSelection(gid: string, checked: boolean) {
    setSelection((previous) => (checked ? [...new Set([...previous, gid])] : previous.filter((item) => item !== gid)))
  }

  useEffect(() => {
    const controller = new AbortController()
    const report = (error: unknown) => {
      if (!controller.signal.aborted)
        notices.notify(errorText(error), { id: 'action-error', tone: 'error', position: 'bottom-right' })
    }
    async function dispatch(action: string) {
      if (action === 'new-task') await invoke('add_window_open', { batch: { manual: true } })
      else if (action === 'open-torrent') {
        const paths = await open({ multiple: true, filters: [{ name: 'BitTorrent', extensions: ['torrent'] }] })
        if (paths?.length) await invoke('add_window_open', { batch: { links: paths } })
      } else if (action === 'pause-all') await commands.pauseAll()
      else if (action === 'resume-all') await commands.resumeAll()
      else if (action === 'preferences' || action === 'settings') settings()
      else if (action === 'about') setPanel('about')
      else if (action === 'show-downloads') {
        setPanel(null)
        setView('all')
      } else if (action === 'release-notes') await openUrl('https://github.com/AnInsomniacy/rayburst/releases')
      else if (action === 'report-issue') await openUrl('https://github.com/AnInsomniacy/rayburst/issues')
    }
    const onAction = (action: string) => {
      void dispatch(action).catch(report)
    }
    async function start() {
      const window = getCurrentWindow()
      await window.setTitle(PRODUCT)
      await window.show()
      await Promise.all([
        observe<TaskSnapshot>('tasks:snapshot', setSnapshot, controller.signal),
        observe<EngineState>('engine-state-changed', setEngine, controller.signal),
        observe<AddInputs>(
          'external-input-open',
          (payload) => {
            if (payload.inputs?.length)
              void invoke('add_window_open', { batch: { inputs: payload.inputs } }).catch(report)
          },
          controller.signal,
        ),
        observe<{ urls?: string[] } | string[]>(
          'deep-link-open',
          (payload) => {
            const links = Array.isArray(payload) ? payload : payload.urls
            if (links?.length) void invoke('add_window_open', { batch: { links } }).catch(report)
          },
          controller.signal,
        ),
        observe<string>('tray-menu-action', onAction, controller.signal),
        observe<string>('menu-event', onAction, controller.signal),
        observe(
          'add-window:submitted',
          () => {
            void commands.refresh().then(setSnapshot).catch(report)
          },
          controller.signal,
        ),
      ])
      const actions = await invoke<{ channel: string; action: string }[]>('take_pending_frontend_actions')
      for (const entry of actions) await dispatch(entry.action).catch(report)
      await invoke('database_initialize')
      const state = await ensureEngine(initialConfig).catch(
        (e: unknown): EngineState => ({ phase: 'failed', error: errorText(e) }),
      )
      if (controller.signal.aborted) return
      setEngine(state)
      if (state.phase === 'running') {
        if (initialConfig.resumeAllWhenAppLaunched) await commands.resumeAll()
        const currentTasks = await commands.refresh()
        if (!controller.signal.aborted) setSnapshot(currentTasks)
      }
      const currentHistory = await invoke<HistoryRecord[]>('history_get_records', { status: null })
      if (!controller.signal.aborted) setHistory(currentHistory)
      const pending = await invoke<{ inputs?: unknown[]; silent?: boolean }>('take_pending_external_inputs')
      const links = await invoke<{ urls?: string[]; silent?: boolean }>('take_pending_deep_links')
      if (pending.inputs?.length || links.urls?.length) {
        await invoke('add_window_open', { batch: { inputs: pending.inputs ?? [], links: links.urls ?? [] } })
      }
      const drop = await getCurrentWebviewWindow().onDragDropEvent(({ payload }) => {
        if (payload.type === 'drop') {
          const links = payload.paths.filter((path) => /\.torrent$/i.test(path))
          if (links.length) void invoke('add_window_open', { batch: { links } }).catch(report)
        }
      })
      if (controller.signal.aborted) drop()
      else controller.signal.addEventListener('abort', drop, { once: true })
    }
    void start().catch(report)
    void getVersion().then(setVersion).catch(report)
    return () => controller.abort()
  }, [initialConfig])

  useEffect(() => {
    const window = getCurrentWindow()
    void window.setDecorations(config.systemTitleBar).catch(() => undefined)
  }, [config.systemTitleBar])

  useEffect(() => {
    void getCurrentWebviewWindow()
      .setZoom(config.uiScale)
      .catch(() => undefined)
  }, [config.uiScale])

  useEffect(() => {
    const clipboard = config.clipboard
    if (!clipboard.enable) return
    let disposed = false
    let unsubscribe: (() => void) | undefined
    async function subscribe() {
      if (await invoke<boolean>('clipboard_baseline_wanted')) {
        const text = (await readText().catch(() => ''))?.trim()
        if (text) await invoke('clipboard_offer', { text })
      }
      const stop = await getCurrentWindow().onFocusChanged(async ({ payload: focused }) => {
        if (!focused || disposed) return
        try {
          const text = (await readText().catch(() => ''))?.trim()
          if (disposed || !text || !detectResource(text, clipboard)) return
          if (await invoke<boolean>('clipboard_offer', { text }))
            await invoke('add_window_open', { batch: { links: [text] } })
        } catch (failure) {
          if (!disposed)
            notices.notify(errorText(failure), { id: 'action-error', tone: 'error', position: 'bottom-right' })
        }
      })
      if (disposed) stop()
      else unsubscribe = stop
    }
    void subscribe().catch(() => undefined)
    return () => {
      disposed = true
      unsubscribe?.()
    }
  }, [config.clipboard])

  async function perform(action: () => Promise<unknown>, refresh = true) {
    try {
      await action()
      if (refresh) {
        const [currentTasks, currentHistory] = await Promise.all([
          commands.refresh(),
          invoke<HistoryRecord[]>('history_get_records', { status: null }),
        ])
        setSnapshot(currentTasks)
        setHistory(currentHistory)
      }
    } catch (error) {
      notices.notify(errorText(error), { id: 'action-error', tone: 'error', position: 'bottom-right' })
    }
  }

  function requestClose() {
    if (config.quitOnClose) void perform(() => getCurrentWindow().close(), false)
    else if (config.minimizeToTrayOnClose) void perform(() => invoke('minimize_to_tray'), false)
    else setCloseChoice(true)
  }

  function selectView(next: string) {
    if (!isScope(next)) return
    setView(next)
    setPage(1)
    setQuery('')
    setSelection([])
    setSelecting(false)
  }
  const scopeNames = {
    all: t('All', '全部'),
    progress: t('In progress', '进行中'),
    completed: t('Completed', '已完成'),
    failed: t('Failed', '失败'),
  }
  const sorts: [Sort, string][] = [
    ['latest', t('Default order', '默认顺序')],
    ['manual', t('Manual order', '手动排序')],
    ['name', t('Name', '名称')],
    ['size', t('Size', '大小')],
    ['speed', t('Speed', '速度')],
    ['progress', t('Progress', '进度')],
    ['oldest', t('Oldest first', '最早优先')],
  ]
  const queueTitle = t('Download queue', '任务队列')
  useEffect(() => {
    const handle = (e: KeyboardEvent) => {
      if (document.querySelector('dialog[open]') || e.isComposing) return
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        document.getElementById('queue-search')?.focus()
      } else if (e.key === 'Escape') {
        setSelection([])
        setSelecting(false)
      } else if (
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        e.key.toLowerCase() === 'n' &&
        !(e.target instanceof Element && e.target.closest('input,textarea,[contenteditable=true]')) &&
        ready
      ) {
        e.preventDefault()
        setNewDownload(true)
      }
    }
    const paste = (e: ClipboardEvent) => {
      if (
        !ready ||
        document.querySelector('dialog[open]') ||
        (e.target instanceof Element && e.target.closest('input,textarea,[contenteditable=true]'))
      )
        return
      const links = e.clipboardData?.getData('text/plain').split(/\r?\n/).map(normalizeUriLine).filter(Boolean)
      if (links?.length && links.every(validSource)) {
        e.preventDefault()
        void invoke('add_window_open', { batch: { links } }).catch((e) =>
          notices.notify(errorText(e), { id: 'action-error', tone: 'error', position: 'bottom-right' }),
        )
      }
    }
    window.addEventListener('keydown', handle)
    window.addEventListener('paste', paste)
    return () => {
      window.removeEventListener('keydown', handle)
      window.removeEventListener('paste', paste)
    }
  }, [ready])
  function showRename(task: Aria2Task) {
    setNewName(taskName(task))
    setRenameError('')
    setRename(task)
  }
  async function moveFile(task: Aria2Task) {
    const dir = await open({ directory: true, multiple: false, defaultPath: task.dir || undefined })
    if (typeof dir === 'string' && dir !== task.dir) await invoke('aria2_move_download', { gid: task.gid, dir })
  }
  function primaryAction(task: Aria2Task) {
    if (task.selectionPrompt)
      return { label: t('Select files', '选文件'), Icon: ListTree, run: () => inspect(task, 'files') }
    if (task.media?.state === 'awaiting-selection')
      return { label: t('Select tracks', '选轨道'), Icon: Music2, run: () => inspect(task, 'tracks') }
    if (fileStates[task.gid] === 'missing')
      return { label: t('File location', '文件位置'), Icon: Search, run: () => setLocation(task) }
    if (checkTaskIsSharing(task) || task.status === 'complete')
      return {
        label: t('Open file', '打开文件'),
        Icon: FolderOpen,
        run: () =>
          void perform(async () => {
            const target = await resolveOpenTarget(task)
            if (target) await commands.openPath(target)
            else inspect(task, 'files')
          }, false),
      }
    if (task.status === 'active' || task.status === 'waiting')
      return { label: t('Pause', '暂停'), Icon: Pause, run: () => void perform(() => commands.pause(task.gid)) }
    if (task.status === 'paused')
      return { label: t('Resume', '继续'), Icon: Play, run: () => void perform(() => commands.resume(task.gid)) }
    return { label: t('Retry', '重试'), Icon: RefreshCw, run: () => void perform(() => retryDownload(task, 'retry')) }
  }
  function taskActions(task: Aria2Task) {
    const path = task.files.find((file) => file.path)?.path
    const uri = task.files.flatMap((file) => file.uris ?? []).find((item) => item.uri)?.uri
    const terminal = task.status === 'complete' || task.status === 'error' || task.status === 'removed'
    const choose = () => inspect(task)
    const position = sort === 'manual' && !query.trim() ? filtered.findIndex((item) => item.gid === task.gid) : -1
    return [
      { label: t('Task details', '任务详情'), icon: <FileText size={15} />, action: choose },
      ...(position >= 0 && filtered.length > 1
        ? [
            {
              label: t('Move up', '上移'),
              icon: <ArrowUp size={15} />,
              disabled: position === 0,
              action: () => void moveTask(task.gid, -1),
            },
            {
              label: t('Move down', '下移'),
              icon: <ArrowDown size={15} />,
              disabled: position === filtered.length - 1,
              action: () => void moveTask(task.gid, 1),
            },
          ]
        : []),
      ...(task.status === 'complete' && (uri || task.bittorrent || task.media)
        ? [
            {
              label: t('Download again', '重新下载'),
              icon: <RefreshCw size={15} />,
              action: () => void perform(() => retryDownload(task, 'redownload')),
            },
          ]
        : []),
      ...(task.bittorrent && task.status !== 'complete' && (task.files.length > 1 || task.selectionPrompt)
        ? [{ label: t('Select files', '选择文件'), icon: <ListTree size={15} />, action: () => inspect(task, 'files') }]
        : []),
      ...(task.media && task.media.tracks?.length
        ? [
            {
              label: t('Media tracks', '选择媒体轨道'),
              icon: <Music2 size={15} />,
              action: () => inspect(task, 'tracks'),
            },
          ]
        : []),
      ...(task.status === 'complete' && path
        ? [
            {
              label: t('Open file', '打开文件'),
              icon: <ExternalLink size={15} />,
              action: () => void perform(() => commands.openPath(path), false),
            },
          ]
        : []),
      ...(path || task.dir
        ? [
            {
              label: t('File location', '文件位置'),
              icon: <FolderOpen size={15} />,
              action: () => setLocation(task),
            },
          ]
        : []),
      ...(task.status === 'complete' && path && fileStates[task.gid] !== 'missing'
        ? [
            ...(task.files.length === 1
              ? [{ label: t('Rename file', '重命名'), icon: <Pencil size={15} />, action: () => showRename(task) }]
              : []),
          ]
        : []),
      ...(canMoveDownload(task) && snapshot.tasks.some((item) => item.gid === task.gid)
        ? [
            {
              label: t('Move download', '移动下载'),
              icon: <FolderInput size={15} />,
              action: () => void perform(() => moveFile(task)),
            },
          ]
        : []),
      ...(uri
        ? [
            {
              label: t('Copy link', '复制链接'),
              icon: <Copy size={15} />,
              action: () => void perform(() => writeText(uri), false),
            },
          ]
        : []),
      ...(checkTaskIsSharing(task)
        ? [{ label: t('Stop sharing', '停止分享'), action: () => void perform(() => commands.done(task.gid)) }]
        : []),
      ...(task.media?.live === 'true' && task.status === 'active'
        ? [
            {
              label: t('Finish recording', '结束录制'),
              action: () => void perform(() => commands.finishMedia(task.gid)),
            },
          ]
        : []),
      ...(terminal
        ? [
            {
              label: t('Remove record', '删除任务记录'),
              icon: <Trash2 size={15} />,
              danger: true,
              action: () =>
                setConfirmation({
                  title: t('Remove this record?', '删除此任务记录？'),
                  action: () => commands.removeRecord(task.gid),
                }),
            },
          ]
        : []),
      {
        label: t('Delete task', '删除任务'),
        icon: <Trash2 size={15} />,
        danger: true,
        action: () => {
          setRemoveFiles(config.deleteFilesWhenSkipConfirm)
          setRemove(task)
        },
      },
    ]
  }

  function bulkActions() {
    const list = selected
    const confirm = (count: number, title: string, action: () => Promise<unknown>) => () =>
      setConfirmation({ title: title + ' (' + count + ')', action })
    const shared = list.filter(checkTaskIsSharing)
    const recordings = list.filter((task) => task.media?.live === 'true' && task.status === 'active')
    const terminal = list.filter(
      (task) => task.status === 'complete' || task.status === 'error' || task.status === 'removed',
    )
    return [
      {
        label: t('Pause', '暂停'),
        disabled: !ready || !list.some((task) => ['active', 'waiting'].includes(task.status)),
        action: () =>
          void perform(() =>
            Promise.all(
              list
                .filter((task) => ['active', 'waiting'].includes(task.status))
                .map((task) => commands.pause(task.gid)),
            ),
          ),
      },
      {
        label: t('Resume', '继续'),
        disabled: !ready || !list.some((task) => task.status === 'paused'),
        action: () =>
          void perform(() =>
            Promise.all(list.filter((task) => task.status === 'paused').map((task) => commands.resume(task.gid))),
          ),
      },
      {
        label: t('Stop sharing', '停止分享'),
        disabled: !shared.length,
        action: confirm(shared.length, t('Stop sharing these tasks?', '停止分享这些任务？'), () =>
          invoke('aria2_batch_finish_sharing', { gids: shared.map((task) => task.gid) }),
        ),
      },
      {
        label: t('Finish recordings', '结束录制'),
        disabled: !recordings.length,
        action: confirm(recordings.length, t('Finish these recordings?', '结束这些录制？'), () =>
          invoke('aria2_batch_finish_media', { gids: recordings.map((task) => task.gid) }),
        ),
      },
      {
        label: t('Remove missing-file records', '清理文件缺失记录'),
        disabled: !terminal.length,
        danger: true,
        action: () =>
          void perform(async () => {
            const states = await commands.fileStates(terminal.map((task) => task.gid))
            const missing = terminal.filter((task) => states[task.gid] === 'missing')
            if (!missing.length) {
              notices.notify(t('No missing files', '没有文件缺失的记录'), { position: 'bottom-right' })
              return
            }
            confirm(missing.length, t('Remove records for missing files?', '清理文件缺失记录？'), () =>
              Promise.all(missing.map((task) => commands.removeRecord(task.gid))),
            )()
          }, false),
      },
      {
        label: t('Remove finished records', '清理已停止记录'),
        disabled: !terminal.length,
        danger: true,
        action: confirm(terminal.length, t('Remove these finished records?', '清理这些已停止记录？'), () =>
          Promise.all(terminal.map((task) => commands.removeRecord(task.gid))),
        ),
      },
      {
        label: t('Delete selected tasks', '删除所选任务'),
        disabled: !list.length,
        danger: true,
        action: confirm(list.length, t('Delete these tasks and keep their files?', '删除这些任务并保留文件？'), () =>
          invoke('aria2_batch_delete_tasks', { tasks: list.map((task) => ({ gid: task.gid, deleteMode: null })) }),
        ),
      },
      { label: t('Clear selection', '清除选择'), disabled: !list.length, action: () => setSelection([]) },
    ]
  }

  function statusLabel(task: Aria2Task) {
    if (fileStates[task.gid] === 'missing') return t('File missing', '文件缺失')
    if (fileStates[task.gid] === 'inaccessible') return t('File inaccessible', '文件无法访问')
    if (task.selectionPrompt) return t('Choose files', '等待选择文件')
    if (checkTaskIsSharing(task))
      return getTaskSharingKind(task) === 'bt' ? t('Seeding', '做种中') : t('Sharing', '分享中')
    if (task.media?.state === 'awaiting-selection') return t('Select tracks', '等待选择轨道')
    const status = {
      active: t('Downloading', '下载中'),
      waiting: t('Queued', '排队中'),
      paused: t('Paused', '已暂停'),
      error: t('Failed', '失败'),
      complete: t('Completed', '已完成'),
      removed: t('Removed', '已移除'),
    }
    return status[task.status]
  }

  const appearance = useMemo(() => {
    const defaults = appearanceDefaults('minimal')
    return {
      ...defaults,
      mode: config.theme === 'auto' ? ('system' as const) : config.theme,
      motion: !config.reduceMotion,
      density: config.taskCardMode === 'compact' ? ('compact' as const) : ('comfortable' as const),
    }
  }, [config.theme, config.reduceMotion, config.taskCardMode])

  const selectionActions = bulkActions()
  const deleteSelection = selectionActions[selectionActions.length - 1]
  return (
    <ThemeProvider appearance={appearance}>
      <UIProvider locale={chinese ? 'zh-CN' : 'en-US'}>
        <ToastProvider controller={notices} maxVisible={1}>
          <div className="desktop-shell">
            <div
              className="workspace-titlebar"
              onMouseDown={(event) => {
                if (
                  config.systemTitleBar ||
                  event.button !== 0 ||
                  !(event.target instanceof HTMLElement) ||
                  event.target.closest('button,a,input,[role=button],.button-row,.desktop-window-actions')
                )
                  return
                if (event.detail === 2) void perform(() => getCurrentWindow().toggleMaximize(), false)
                else void perform(() => getCurrentWindow().startDragging(), false)
              }}
            >
              <ShellHeader
                title={PRODUCT}
                draggable={!config.systemTitleBar}
                actions={
                  <div className="button-row">
                    {!ready && (
                      <QueueMenu
                        label={
                          engine.failure?.message ||
                          engine.error ||
                          (engineUnavailable
                            ? t('Engine unavailable', '引擎未就绪')
                            : t('Starting engine', '引擎启动中'))
                        }
                        icon={<Gauge size={16} />}
                        items={[
                          {
                            label:
                              engine.failure?.message ||
                              engine.error ||
                              (engineUnavailable
                                ? t('Engine unavailable', '引擎未就绪')
                                : t('Starting engine…', '正在启动引擎…')),
                            disabled: true,
                            action: () => {},
                          },
                          ...(engineUnavailable
                            ? [
                                {
                                  label: t('Retry engine', '重试启动引擎'),
                                  action: () => void perform(async () => setEngine(await ensureEngine(config)), false),
                                },
                                {
                                  label: t('Recover runtime state', '恢复运行状态'),
                                  action: () =>
                                    setConfirmation({
                                      title: t('Recover engine runtime state?', '恢复引擎运行状态？'),
                                      action: async () =>
                                        setEngine(await invoke<EngineState>('engine_recover_runtime_state')),
                                    }),
                                },
                              ]
                            : []),
                        ]}
                      />
                    )}
                    <IconButton label={t('Settings', '设置')} onClick={() => settings()}>
                      <Settings2 size={17} />
                    </IconButton>
                    <QueueMenu
                      label={t('Application menu', '应用菜单')}
                      items={[
                        {
                          label: t('Refresh queue', '刷新队列'),
                          icon: <RefreshCw size={15} />,
                          action: () => void perform(commands.refresh),
                        },
                        {
                          label: t('Browser extension', '浏览器扩展'),
                          icon: <Puzzle size={15} />,
                          action: () => setPanel('extension'),
                        },
                        { label: t('About', '关于'), icon: <Info size={15} />, action: () => setPanel('about') },
                        {
                          label: config.speedLimitEnabled
                            ? t('Disable speed limits', '关闭限速')
                            : t('Enable speed limits', '开启限速'),
                          icon: <Gauge size={15} />,
                          action: () =>
                            void perform(async () => {
                              const next = { ...config, speedLimitEnabled: !config.speedLimitEnabled }
                              await saveConfig(next)
                              setConfig(next)
                            }, false),
                        },
                      ]}
                    />
                    <Button variant="primary" size="small" disabled={!ready} onClick={() => setNewDownload(true)}>
                      <Plus size={15} />
                      {t('New download', '新建下载')}
                    </Button>
                  </div>
                }
                windowControls={
                  !config.systemTitleBar && (
                    <div className="desktop-window-actions">
                      <IconButton
                        label={t('Minimize', '最小化')}
                        size="small"
                        onClick={() => void perform(() => getCurrentWindow().minimize(), false)}
                      >
                        <Minus size={15} />
                      </IconButton>
                      <IconButton
                        label={t('Maximize or restore', '最大化或还原')}
                        size="small"
                        onClick={() => void perform(() => getCurrentWindow().toggleMaximize(), false)}
                      >
                        <Square size={13} />
                      </IconButton>
                      <IconButton label={t('Close', '关闭')} size="small" onClick={requestClose}>
                        <X size={16} />
                      </IconButton>
                    </div>
                  )
                }
              />
            </div>
            <main className="queue-workspace">
              <TransferStrip snapshot={snapshot} iec={config.iecSizeUnits} t={t} />
              <div className="queue-heading">
                <h1>
                  {queueTitle} <Badge>{tasks.length}</Badge>
                </h1>
                <div className="button-row">
                  <div className="queue-search-wrap">
                    <SearchField
                      aria-keyshortcuts="Control+k Meta+k"
                      id="queue-search"
                      label={t('Search downloads', '搜索任务')}
                      placeholder={t('Search downloads', '搜索任务')}
                      value={query}
                      onChange={(v) => {
                        setQuery(v)
                        setPage(1)
                        setSelection([])
                      }}
                    />
                    {!query && <kbd aria-hidden="true">{/Mac/.test(navigator.platform) ? '⌘ K' : 'Ctrl K'}</kbd>}
                  </div>
                  {filtered.length > 1 && (
                    <QueueMenu
                      label={t('Sort', '排序')}
                      icon={<SlidersHorizontal size={16} />}
                      items={sorts.map(([key, label]) => ({
                        label,
                        icon: key === sort ? <Check size={15} /> : undefined,
                        action: () => {
                          setSort(key)
                          setPage(1)
                          setSelection([])
                        },
                      }))}
                    />
                  )}
                </div>
              </div>
              <div className="queue-filters">
                <Segmented
                  label={t('Filter downloads', '任务筛选')}
                  value={view}
                  onChange={selectView}
                  options={scopes.map((id) => ({
                    value: id,
                    label: scopeNames[id],
                    count: counts[id],
                  }))}
                />
                {!!pageTasks.length && (
                  <Button
                    size="small"
                    variant="ghost"
                    aria-pressed={selecting}
                    onClick={() => {
                      setSelecting(!selecting)
                      setSelection([])
                    }}
                  >
                    <ListChecks size={15} />
                    {selecting ? t('Done', '退出选择') : t('Select', '批量选择')}
                  </Button>
                )}
              </div>
              <FloatingActionBar
                className="selection-dock"
                label={t('Batch actions', '批量操作')}
                open={
                  selecting &&
                  !!pageTasks.length &&
                  !panel &&
                  !detail &&
                  !confirmation &&
                  !newDownload &&
                  !remove &&
                  !rename &&
                  !location
                }
                bottom={16}
              >
                <div className="dock-selection">
                  <Checkbox
                    label=""
                    inputProps={{ 'aria-label': t('Select this page', '选择本页任务') }}
                    checked={!!pageTasks.length && selected.length === pageTasks.length}
                    indeterminate={!!selected.length && selected.length !== pageTasks.length}
                    onChange={(v) => setSelection(v ? pageTasks.map((t) => t.gid) : [])}
                  />
                  <strong aria-live="polite">
                    {t(
                      `Selected ${selected.length} ${selected.length === 1 ? 'item' : 'items'}`,
                      `已选中 ${selected.length} 项`,
                    )}
                  </strong>
                </div>
                <Divider orientation="vertical" inset={0} spacing={0} />
                <div className="dock-actions">
                  {selectionActions.slice(0, 2).map((action, index) => (
                    <IconButton
                      key={action.label}
                      size="small"
                      label={action.label}
                      disabled={action.disabled}
                      onClick={action.action}
                    >
                      {index === 0 ? <Pause size={16} /> : <Play size={16} />}
                    </IconButton>
                  ))}
                  <IconButton
                    size="small"
                    label={deleteSelection.label}
                    disabled={deleteSelection.disabled}
                    onClick={deleteSelection.action}
                  >
                    <Trash2 size={16} />
                  </IconButton>
                  <QueueMenu
                    disabled={selectionActions.slice(2, -1).every((action) => action.disabled)}
                    label={t('More batch actions', '更多批量操作')}
                    items={selectionActions.slice(2, -1)}
                  />
                </div>
                <Divider orientation="vertical" inset={0} spacing={0} />
                <IconButton
                  size="small"
                  label={t('Exit selection', '退出选择')}
                  onClick={() => {
                    setSelecting(false)
                    setSelection([])
                  }}
                >
                  <X size={15} />
                </IconButton>
              </FloatingActionBar>
              {pageTasks.length ? (
                <div className="queue-table">
                  <TableMarkup
                    aria-label={queueTitle}
                    density={config.taskCardMode === 'compact' ? 'compact' : 'comfortable'}
                  >
                    <TableMarkup.Thead>
                      <TableMarkup.Tr>
                        <TableMarkup.Th>{t('File name', '文件名称')}</TableMarkup.Th>
                        <TableMarkup.Th>{t('Transfer status', '传输状态')}</TableMarkup.Th>
                        <TableMarkup.Th ta="right">{t('Actions', '操作')}</TableMarkup.Th>
                      </TableMarkup.Tr>
                    </TableMarkup.Thead>
                    <TableMarkup.Tbody>
                      {pageTasks.map((task) => {
                        const name = taskName(task)
                        const pct = Math.round(progress(task))
                        const primary = primaryAction(task)
                        return (
                          <TableMarkup.Tr
                            className={config.taskCardMode === 'compact' ? 'queue-row compact' : 'queue-row'}
                            key={task.gid}
                            draggable={task.status === 'complete' || checkTaskIsSharing(task)}
                            onDragStart={(event) => void dragTaskContent(task, event.nativeEvent)}
                            onDoubleClick={(event) => {
                              if (canOpenTaskContent(task, event.nativeEvent))
                                void perform(async () => {
                                  const path = await resolveOpenTarget(task)
                                  if (path) await commands.openPath(path)
                                }, false)
                            }}
                          >
                            <TableMarkup.Td>
                              <div className="task-file-cell">
                                <span
                                  className="pick-slot"
                                  data-open={selecting}
                                  inert={!selecting}
                                  aria-hidden={!selecting}
                                >
                                  <span>
                                    <Checkbox
                                      label=""
                                      inputProps={{ 'aria-label': t('Select', '选择') + ' ' + name }}
                                      checked={selection.includes(task.gid)}
                                      onChange={(v) => updateSelection(task.gid, v)}
                                    />
                                  </span>
                                </span>
                                <button type="button" className="task-file" onClick={() => inspect(task)} title={name}>
                                  <FileMark name={name} />
                                  <span>
                                    <strong>{name}</strong>
                                    <small>
                                      {fileTypeLabel(name, t)} ·{' '}
                                      {task.status !== 'complete' &&
                                        bytes(task.completedLength, config.iecSizeUnits) + ' / '}
                                      {bytes(task.totalLength, config.iecSizeUnits)}
                                      {task.bittorrent
                                        ? ' · BT'
                                        : task.ed2k
                                          ? ' · eD2k'
                                          : task.media
                                            ? ' · ' + task.media.protocol.toUpperCase()
                                            : ''}
                                      {Number(task.connections) > 0
                                        ? ' · ' + task.connections + ' ' + t('connections', '连接')
                                        : ''}
                                    </small>
                                  </span>
                                </button>
                              </div>
                            </TableMarkup.Td>
                            <TableMarkup.Td>
                              <div className="queue-status">
                                {task.status === 'active' &&
                                !checkTaskIsSharing(task) &&
                                !task.selectionPrompt &&
                                task.media?.state !== 'awaiting-selection' ? (
                                  <>
                                    <div>
                                      <span>
                                        <ArrowDown size={12} />
                                        {bytes(task.downloadSpeed, config.iecSizeUnits)}/s
                                      </span>
                                      <small title={remaining(task)}>{pct}%</small>
                                    </div>
                                    <Progress value={pct} label={name} />
                                  </>
                                ) : (
                                  <Badge
                                    tone={
                                      task.status === 'error' || fileStates[task.gid] === 'missing'
                                        ? 'warning'
                                        : task.status === 'complete'
                                          ? 'success'
                                          : 'neutral'
                                    }
                                  >
                                    {statusLabel(task)}
                                  </Badge>
                                )}
                              </div>
                            </TableMarkup.Td>
                            <TableMarkup.Td>
                              <div className="task-actions">
                                <IconButton size="small" label={primary.label} onClick={primary.run}>
                                  <primary.Icon size={17} />
                                </IconButton>
                                <QueueMenu
                                  label={t('More actions', '更多操作') + ' ' + name}
                                  items={taskActions(task)}
                                />
                              </div>
                            </TableMarkup.Td>
                          </TableMarkup.Tr>
                        )
                      })}
                    </TableMarkup.Tbody>
                  </TableMarkup>
                </div>
              ) : (
                <div className="queue-placeholder">
                  <Placeholder
                    variant={query ? 'search' : 'empty'}
                    title={
                      query
                        ? t('No matches', '没有匹配的任务')
                        : view === 'all'
                          ? t('Your queue is empty', '下载队列为空')
                          : t('No tasks here', '当前分类没有任务')
                    }
                    description={
                      !tasks.length && !query
                        ? t('Paste a link or drop a torrent here.', '粘贴下载链接，或将种子文件拖入窗口。')
                        : undefined
                    }
                  >
                    {query ? (
                      <Button
                        size="small"
                        onClick={() => {
                          setQuery('')
                          setSelection([])
                        }}
                      >
                        {t('Clear search', '清除搜索')}
                      </Button>
                    ) : (
                      view !== 'all' && (
                        <Button size="small" onClick={() => selectView('all')}>
                          {t('All downloads', '查看全部任务')}
                        </Button>
                      )
                    )}
                  </Placeholder>
                </div>
              )}
              {filtered.length > pageSize && (
                <Pagination
                  compact
                  size="small"
                  page={activePage}
                  pageSize={pageSize}
                  total={filtered.length}
                  onPageChange={(n) => {
                    setPage(n)
                    setSelection([])
                  }}
                />
              )}
            </main>
            {usedSettings && (
              <Suspense fallback={null}>
                <Settings
                  open={panel === 'settings'}
                  target={settingsTarget}
                  onClose={() => setPanel(null)}
                  config={config}
                  text={t}
                  onSave={setConfig}
                />
              </Suspense>
            )}
            {(panel === 'extension' || panel === 'about') && (
              <ProductDialog
                page={panel}
                version={version}
                config={config}
                engine={engine}
                text={t}
                onSettings={settings}
                onClose={() => setPanel(null)}
              />
            )}
          </div>
          {newDownload && (
            <DownloadForm
              config={config}
              text={t}
              onClose={() => setNewDownload(false)}
              onSubmitted={() => {
                setNewDownload(false)
                if (config.newTaskShowDownloading) selectView('progress')
                void perform(commands.refresh)
              }}
            />
          )}
          {location && (
            <FileLocation
              key={location.gid}
              task={tasks.find((item) => item.gid === location.gid) ?? location}
              state={fileStates[location.gid]}
              engineOwned={snapshot.tasks.some((item) => item.gid === location.gid)}
              iec={config.iecSizeUnits}
              text={t}
              onClose={() => setLocation(null)}
              onRename={showRename}
              onMove={async (task) => {
                await moveFile(task)
                await perform(commands.refresh)
              }}
              onRetry={async (task) => {
                await retryDownload(task, 'redownload')
                setLocation(null)
                await perform(commands.refresh)
              }}
            />
          )}
          {rename && (
            <Dialog
              open
              title={t('Rename file', '重命名文件')}
              busy={renaming}
              onClose={() => {
                if (!renaming) setRename(null)
              }}
              footer={
                <Button
                  disabled={!newName.trim() || renaming}
                  variant="primary"
                  onClick={async () => {
                    setRenaming(true)
                    try {
                      await invoke('rename_completed_file', { gid: rename.gid, name: newName.trim() })
                      setRename(null)
                      await perform(commands.refresh)
                    } catch (e) {
                      setRenameError(errorText(e))
                    } finally {
                      setRenaming(false)
                    }
                  }}
                >
                  {t('Save', '保存')}
                </Button>
              }
            >
              <Input label={t('File name', '文件名')} value={newName} onChange={(e) => setNewName(e.target.value)} />
              {renameError && <p role="alert">{renameError}</p>}
            </Dialog>
          )}
          {detail && (
            <TaskDetails
              key={detail.gid}
              initialTab={detailTab}
              snapshot={snapshot.tasks.find((t) => t.gid === detail.gid)}
              initial={tasks.find((item) => item.gid === detail.gid) ?? detail}
              history={history.find((item) => item.gid === detail.gid)}
              statusText={statusLabel(tasks.find((item) => item.gid === detail.gid) ?? detail)}
              onLocation={setLocation}
              config={config}
              text={t}
              onClose={() => setDetail(null)}
            />
          )}
          {closeChoice && (
            <Dialog
              open
              title={t('Close Faster?', '关闭 Faster？')}
              onClose={() => setCloseChoice(false)}
              footer={
                <div className="button-row">
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setCloseChoice(false)
                      void perform(() => invoke('minimize_to_tray'), false)
                    }}
                  >
                    {t('Minimize to tray', '最小化到托盘')}
                  </Button>
                  <Button
                    variant="primary"
                    onClick={() => {
                      setCloseChoice(false)
                      void perform(() => getCurrentWindow().close(), false)
                    }}
                  >
                    {t('Quit', '退出')}
                  </Button>
                </div>
              }
            >
              <p>{t('Downloads can continue in the tray.', '最小化到托盘后可以继续下载。')}</p>
            </Dialog>
          )}
          {confirmation && (
            <Dialog
              open
              title={confirmation.title}
              variant="confirm"
              onClose={() => setConfirmation(null)}
              footer={
                <div className="button-row">
                  <Button variant="secondary" onClick={() => setConfirmation(null)}>
                    {t('Cancel', '取消')}
                  </Button>
                  <Button
                    variant="primary"
                    onClick={() => {
                      const { action } = confirmation
                      setConfirmation(null)
                      void perform(action)
                    }}
                  >
                    {t('Confirm', '确认')}
                  </Button>
                </div>
              }
            >
              <p>{confirmation.title}</p>
            </Dialog>
          )}
          {remove && (
            <Dialog
              open
              title={t('Remove this download?', '移除这个任务？')}
              variant="confirm"
              tone="danger"
              onClose={() => setRemove(null)}
              footer={
                <div className="button-row">
                  <Button variant="secondary" onClick={() => setRemove(null)}>
                    {t('Cancel', '取消')}
                  </Button>
                  <Button
                    variant="danger"
                    onClick={() => {
                      const gid = remove.gid
                      setRemove(null)
                      void perform(() =>
                        invoke('aria2_delete_task', { gid, deleteMode: removeFiles ? config.fileDeletionMode : null }),
                      )
                    }}
                  >
                    {t('Remove', '移除')}
                  </Button>
                </div>
              }
            >
              <p className="wrap-text">{taskName(remove)}</p>
              <Checkbox
                label={t('Also delete downloaded files', '同时删除已下载文件')}
                checked={removeFiles}
                onChange={setRemoveFiles}
              />
            </Dialog>
          )}
        </ToastProvider>
      </UIProvider>
    </ThemeProvider>
  )
}
