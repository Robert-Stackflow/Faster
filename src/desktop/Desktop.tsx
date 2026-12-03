import { useEffect, useMemo, useRef, useState } from 'react'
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
  RadioGroup,
  Dialog,
  IconButton,
  Input,
  Pagination,
  SearchField,
  Select,
  UIProvider,
  ToastProvider,
  createToaster,
  ThemeProvider,
  Tooltip,
  appearanceDefaults,
} from '@robert-stackflow/oneui'
import {
  ArrowDown,
  ListChecks,
  CalendarClock,
  CircleCheck,
  CircleX,
  ArrowDownAZ,
  ArrowDownWideNarrow,
  ChartPie,
  History,
  ListEnd,
  FolderOpen,
  FileText,
  FileX,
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
  Settings as SettingsIcon,
  Square,
  X,
} from 'lucide-react'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow'
import { openUrl } from '@tauri-apps/plugin-opener'
import { readText } from '@tauri-apps/plugin-clipboard-manager'
import { exit } from '@tauri-apps/plugin-process'
import { normalizeUriLine } from '@shared/utils/batchHelpers'
import { validSource } from './downloadSources'
import { detectResource } from '@shared/utils/resource'
import { open } from '@tauri-apps/plugin-dialog'
import { FileLocation, canMoveDownload } from './FileLocation'
import { ProductDialog } from './ProductDialog'
import { QueueMenu } from './QueueMenu'
import { listTaskQueues, TaskQueuesDialog, type QueueDialog, type TaskQueues } from './TaskQueues'
import { FileMark, fileTypeLabel, TransferStatusBar } from './TransferStrip'
import { getDownloadPieces } from './downloadPieces'
import { DownloadProgressBar, formatPieceSize } from './DownloadProgressBar'
import { getVersion } from '@tauri-apps/api/app'
import { canRestart, checkTaskIsSharing, getTaskSharingKind, resolveOpenTarget } from '@shared/utils/task'
import { applyManualOrder, sortTasks, stepManualOrder, type SortDirection } from '@/composables/useTaskSort'
import { mergeHistoryIntoTasks } from '@/composables/useTaskLifecycle'
import type { AppConfig, Aria2Task, FileDeletionMode, HistoryRecord, TaskSnapshot } from '@shared/types'
import {
  bytes,
  commands,
  copyTaskLink,
  ensureEngine,
  errorText,
  invoke,
  observe,
  progress,
  persistPreferencePatch,
  remaining,
  retryDownload,
  taskName,
  type EngineState,
  type AddInputs,
} from './native'
import { TaskDetails } from './TaskDetails'
import { Settings } from './Settings'
import { canOpenTaskContent, dragTaskContent } from './taskContent'
import { isTaskRemovalAction, taskRemovalActions, type TaskRemovalAction } from './taskRemoval'
import { transferActionLabel, useTransferActions, waitingForConnection } from './transferActions'

const PRODUCT = 'Faster'
type View = 'all' | 'progress' | 'completed' | 'failed'
type Sort = 'manual' | 'added-at' | 'completed-at' | 'name' | 'size' | 'speed' | 'progress'
const sortIcons = {
  'added-at': CalendarClock,
  'completed-at': History,
  manual: ListEnd,
  name: ArrowDownAZ,
  size: ArrowDownWideNarrow,
  speed: Gauge,
  progress: ChartPie,
} as const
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

function TaskNameTooltip({
  name,
  children,
}: {
  name: string
  children: React.ComponentProps<typeof Tooltip>['children']
}) {
  const anchor = useRef<HTMLDivElement>(null)
  const [truncated, setTruncated] = useState(false)
  useEffect(() => {
    const host = anchor.current
    if (!host) return
    const measure = () => {
      const title = host.querySelector('strong')
      setTruncated(Boolean(title && (title.scrollWidth > title.clientWidth || title.scrollHeight > title.clientHeight)))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(host)
    return () => observer.disconnect()
  }, [name])
  return (
    <div ref={anchor} className="queue-name-tip">
      <Tooltip content={name} disabled={!truncated}>
        {children}
      </Tooltip>
    </div>
  )
}

export function Desktop({ config: initialConfig }: Props) {
  const [config, setConfig] = useState(initialConfig)
  const [snapshot, setSnapshot] = useState(emptySnapshot)
  const [engine, setEngine] = useState<EngineState>({ phase: 'starting' })
  const [view, setView] = useState<View>('all')
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<Sort>('added-at')
  const [sortDirection, setSortDirection] = useState<SortDirection>('desc')
  const [births, setBirths] = useState<Map<string, string>>(new Map())
  const [databaseReady, setDatabaseReady] = useState(false)
  const [taskQueues, setTaskQueues] = useState<TaskQueues>({ queues: [], assignments: {} })
  const [queueFilter, setQueueFilter] = useState('all')
  const [queueDialog, setQueueDialog] = useState<QueueDialog>()
  useEffect(() => {
    if (!databaseReady) return
    let current = true
    void listTaskQueues()
      .then((queues) => {
        if (current) setTaskQueues(queues)
      })
      .catch(() => undefined)
    return () => {
      current = false
    }
  }, [databaseReady])
  const observed = useRef(new Set<string>())
  const [page, setPage] = useState(1)
  const [panel, setPanel] = useState<'settings' | 'about' | 'extension' | null>(null)
  const [usedSettings, setUsedSettings] = useState(false)
  const [selecting, setSelecting] = useState(false)
  const [taskDialog, setTaskDialog] = useState<{
    kind: 'details' | 'location' | 'rename'
    task: Aria2Task
    tab?: string
  } | null>(null)
  const detail = taskDialog?.kind === 'details' ? taskDialog.task : null
  const location = taskDialog?.kind === 'location' ? taskDialog.task : null
  const rename = taskDialog?.kind === 'rename' ? taskDialog.task : null
  const showLocation = (task: Aria2Task) => setTaskDialog({ kind: 'location', task })
  const [newName, setNewName] = useState(''),
    [renameError, setRenameError] = useState(''),
    [renaming, setRenaming] = useState(false)
  function inspect(task: Aria2Task, tab = 'general') {
    setTaskDialog({ kind: 'details', task, tab })
  }
  function settings(target: 'extension' | null = null) {
    setSettingsTarget(target)
    setUsedSettings(true)
    setPanel('settings')
  }
  const [closeChoice, setCloseChoice] = useState(false)
  const [remove, setRemove] = useState<Aria2Task[] | null>(null)
  const [selection, setSelection] = useState<string[]>([])
  const [history, setHistory] = useState<HistoryRecord[]>([])
  const [fileStates, setFileStates] = useState<Record<string, string>>({})
  const [removalAction, setRemovalAction] = useState<TaskRemovalAction>('record')
  const [savingRemoval, setSavingRemoval] = useState(false)
  const readingRemovalPolicy = useRef(false)
  const cancelRemoval = useRef<HTMLButtonElement>(null)
  const [confirmation, setConfirmation] = useState<{
    title: string
    description?: string
    action: () => Promise<unknown>
  } | null>(null)
  const [notices] = useState(createToaster)
  const [settingsTarget, setSettingsTarget] = useState<'extension' | null>(null)
  const [version, setVersion] = useState('')
  const chinese = (config.locale && config.locale !== 'auto' ? config.locale : navigator.language)
    .toLowerCase()
    .startsWith('zh')
  const t = (english: string, chineseText: string) => (chinese ? chineseText : english)
  const removalLabels: Record<TaskRemovalAction, string> = {
    record: t('Remove download record only', '仅删除下载记录'),
    trash: t('Move files to the recycle bin', '将文件移入回收站'),
    permanent: t('Permanently delete files', '永久删除文件'),
  }
  const transfers = useTransferActions(
    snapshot.tasks,
    () => {
      void commands.refresh().catch(() => undefined)
    },
    (error) => notices.notify(errorText(error), { id: 'action-error', tone: 'error' }),
  )
  const ready = engine.phase === 'running'
  const engineUnavailable = engine.phase === 'failed' || engine.phase === 'stopped'
  const tasks = useMemo(() => mergeHistoryIntoTasks(snapshot.tasks, history), [snapshot.tasks, history])

  const historyByTask = useMemo(() => new Map(history.map((record) => [record.gid, record])), [history])
  const addedAt = useMemo(() => {
    const index = new Map(births)
    for (const record of history) {
      const time = record.added_at ?? record.created_at
      if (time && !index.has(record.gid)) index.set(record.gid, time)
    }
    return index
  }, [births, history])
  const completedAt = useMemo(
    () =>
      new Map(history.flatMap((record) => (record.completed_at ? [[record.gid, record.completed_at] as const] : []))),
    [history],
  )

  useEffect(() => {
    if (!databaseReady) return
    const fresh = snapshot.tasks.filter((task) => !observed.current.has(task.gid))
    if (!fresh.length) return
    for (const task of fresh) observed.current.add(task.gid)
    void invoke<[string, string][]>('history_load_births')
      .then((entries) => setBirths(new Map(entries)))
      .catch(() => {
        for (const task of fresh) observed.current.delete(task.gid)
      })
  }, [databaseReady, snapshot.tasks])

  const rowTime = useMemo(
    () =>
      new Intl.DateTimeFormat(chinese ? 'zh-CN' : undefined, {
        month: 'numeric',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      }),
    [chinese],
  )

  const queueTasks = useMemo(() => {
    if (queueFilter === 'all') return tasks
    return tasks.filter((task) => (taskQueues.assignments[task.gid]?.queueId ?? 'unassigned') === queueFilter)
  }, [tasks, taskQueues, queueFilter])

  const counts = useMemo(
    () => ({
      all: queueTasks.length,
      progress: queueTasks.filter((item) => matches(item, 'progress')).length,
      completed: queueTasks.filter((item) => matches(item, 'completed')).length,
      failed: queueTasks.filter((item) => matches(item, 'failed')).length,
    }),
    [queueTasks],
  )
  const filtered = useMemo(() => {
    const term = query.trim().toLocaleLowerCase()
    const list = queueTasks.filter(
      (task) => matches(task, view) && (!term || taskName(task).toLocaleLowerCase().includes(term)),
    )
    if (sort === 'manual') {
      applyManualOrder(list, config.taskManualOrder[view], (fresh) => sortTasks(fresh, 'added-at', 'desc', addedAt))
      if (sortDirection === 'asc') list.reverse()
    } else {
      sortTasks(list, sort, sortDirection, addedAt, completedAt)
    }
    return list
  }, [queueTasks, view, query, sort, sortDirection, config.taskManualOrder, addedAt, completedAt])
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

  const showDownloading = useRef(config.newTaskShowDownloading)
  showDownloading.current = config.newTaskShowDownloading
  const orderSaving = useRef(false)
  async function moveTask(from: string, offset: -1 | 1) {
    if (orderSaving.current || sort !== 'manual' || query.trim()) return
    const moved = stepManualOrder(filtered, from, offset)
    if (!moved) return
    const taskManualOrder = {
      ...config.taskManualOrder,
      [view]: sortDirection === 'asc' ? [...moved.order].reverse() : moved.order,
    }
    orderSaving.current = true
    try {
      await persistPreferencePatch({ taskManualOrder })
      setConfig((value) => ({ ...value, taskManualOrder }))
      setPage(Math.floor(moved.index / pageSize) + 1)
    } catch (error) {
      notices.notify(errorText(error), { id: 'action-error', tone: 'error' })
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
      if (!controller.signal.aborted) notices.notify(errorText(error), { id: 'action-error', tone: 'error' })
    }
    let historyTimer: ReturnType<typeof setTimeout>
    const refreshHistory = () => {
      clearTimeout(historyTimer)
      historyTimer = setTimeout(() => {
        void invoke<HistoryRecord[]>('history_get_records', { status: null })
          .then((records) => {
            if (!controller.signal.aborted) setHistory(records)
          })
          .catch(report)
      }, 150)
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
      } else if (action === 'release-notes') await openUrl('https://github.com/Robert-Stackflow/Faster/releases')
      else if (action === 'report-issue') await openUrl('https://github.com/Robert-Stackflow/Faster/issues')
    }
    const onAction = (action: string) => {
      void dispatch(action).catch(report)
    }
    async function start() {
      const window = getCurrentWindow()
      await window.setTitle(PRODUCT)
      const startInTray =
        initialConfig.autoHideWindow && initialConfig.showTrayIcon && (await invoke<boolean>('is_autostart_launch'))
      if (!startInTray) await window.show()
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
        observe('show-exit-dialog', () => setCloseChoice(true), controller.signal),
        observe('task-monitor:complete', refreshHistory, controller.signal),
        observe('task-monitor:p2p-download-complete', refreshHistory, controller.signal),
        observe('task-monitor:error', refreshHistory, controller.signal),
        observe('history:maintenance', refreshHistory, controller.signal),
        observe(
          'add-window:submitted',
          () => {
            if (showDownloading.current) selectView('progress')
            void invoke<[string, string][]>('history_load_births')
              .then((entries) => setBirths(new Map(entries)))
              .catch(report)
            void commands.refresh().then(setSnapshot).catch(report)
          },
          controller.signal,
        ),
      ])
      const actions = await invoke<{ channel: string; action: string }[]>('take_pending_frontend_actions')
      for (const entry of actions) await dispatch(entry.action).catch(report)
      await invoke('database_initialize')
      if (!controller.signal.aborted) setDatabaseReady(true)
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
          const links = payload.paths.filter((path) => /\.(?:torrent|meta4)$/i.test(path))
          if (links.length) void invoke('add_window_open', { batch: { links } }).catch(report)
        }
      })
      if (controller.signal.aborted) drop()
      else controller.signal.addEventListener('abort', drop, { once: true })
    }
    void start().catch(report)
    void getVersion().then(setVersion).catch(report)
    return () => {
      clearTimeout(historyTimer)
      controller.abort()
    }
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
          await invoke('clipboard_process', { text })
        } catch (failure) {
          if (!disposed) notices.notify(errorText(failure), { id: 'action-error', tone: 'error' })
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
      notices.notify(errorText(error), { id: 'action-error', tone: 'error' })
    }
  }

  function requestClose() {
    void perform(() => getCurrentWindow().close(), false)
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
    ['added-at', t('Added time', '添加时间')],
    ['completed-at', t('Completion time', '完成时间')],
    ['manual', t('Manual order', '手动排序')],
    ['name', t('Name', '名称')],
    ['size', t('Size', '大小')],
    ['speed', t('Speed', '速度')],
    ['progress', t('Progress', '进度')],
  ]
  const sortLabel = sorts.find(([key]) => key === sort)?.[1]
  const SortIcon = sortIcons[sort]
  const DirectionIcon = sortDirection === 'asc' ? ArrowUp : ArrowDown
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
        openDownload()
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
          notices.notify(errorText(e), { id: 'action-error', tone: 'error' }),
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
  function openDownload() {
    void perform(() => invoke('add_window_open', { batch: { manual: true } }), false)
  }
  async function showInFolder(task: Aria2Task) {
    const target = await resolveOpenTarget(task)
    const unavailable = ['missing', 'inaccessible'].includes(fileStates[task.gid])
    if (target && target !== task.dir && !unavailable) return commands.showInFolder(target)
    if (task.dir) return commands.openPath(task.dir)
    showLocation(task)
  }
  function showRename(task: Aria2Task) {
    setNewName(taskName(task))
    setRenameError('')
    setTaskDialog({ kind: 'rename', task })
  }
  async function moveFile(task: Aria2Task) {
    const dir = await open({ directory: true, multiple: false, defaultPath: task.dir || undefined })
    if (typeof dir === 'string' && dir !== task.dir) await invoke('aria2_move_download', { gid: task.gid, dir })
  }
  function primaryAction(task: Aria2Task) {
    if (task.selectionPrompt)
      return { label: t('Select files', '选文件'), Icon: ListTree, run: () => inspect(task, 'status') }
    if (task.media?.state === 'awaiting-selection')
      return { label: t('Select tracks', '选轨道'), Icon: Music2, run: () => inspect(task, 'tracks') }
    if (fileStates[task.gid] === 'missing')
      return { label: t('File location', '文件位置'), Icon: Search, run: () => showLocation(task) }
    if (checkTaskIsSharing(task) || task.status === 'complete')
      return {
        label: t('Open file', '打开文件'),
        Icon: ExternalLink,
        run: () =>
          void perform(async () => {
            const target = await resolveOpenTarget(task)
            if (target) await commands.openPath(target)
            else showLocation(task)
          }, false),
      }
    if (task.status === 'active' || task.status === 'waiting')
      return { label: t('Pause', '暂停'), Icon: Pause, run: () => void transfers.run(task.gid, 'pause') }
    if (task.status === 'paused')
      return { label: t('Resume', '继续'), Icon: Play, run: () => void transfers.run(task.gid, 'resume') }
    return { label: t('Retry', '重试'), Icon: RefreshCw, run: () => void perform(() => retryDownload(task, 'retry')) }
  }
  async function downloadAgain(task: Aria2Task) {
    await retryDownload(task, 'redownload')
    setView((current) => (current === 'completed' || current === 'failed' ? 'all' : current))
  }

  function taskActions(task: Aria2Task) {
    const path = task.files.find((file) => file.path)?.path
    const uri = task.files.flatMap((file) => file.uris ?? []).find((item) => item.uri)?.uri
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
      ...((task.status === 'complete' || task.status === 'removed') && canRestart(task)
        ? [
            {
              label: t('Download again', '重新下载'),
              icon: <RefreshCw size={15} />,
              action: () => void perform(() => downloadAgain(task)),
            },
          ]
        : []),
      ...(task.bittorrent && task.status !== 'complete' && (task.files.length > 1 || task.selectionPrompt)
        ? [
            {
              label: t('Select files', '选择文件'),
              icon: <ListTree size={15} />,
              action: () => inspect(task, 'status'),
            },
          ]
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
              action: () => showLocation(task),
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
      ...(databaseReady && taskQueues.queues.length > 0 && ready && matches(task, 'progress')
        ? [
            {
              label: t('Move to queue', '移至队列'),
              icon: <ListEnd size={15} />,
              action: () => setQueueDialog({ kind: 'move', gids: [task.gid] }),
            },
          ]
        : []),
      ...(uri
        ? [
            {
              label: t('Copy link', '复制链接'),
              icon: <Copy size={15} />,
              action: () =>
                void perform(async () => {
                  await copyTaskLink(uri)
                  notices.notify(t('Link copied', '已复制链接'), { id: 'clipboard', tone: 'success' })
                }, false),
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
      {
        label: t('Delete task', '删除任务'),
        icon: <Trash2 size={15} />,
        danger: true,
        action: () => requestTaskRemoval([task]),
      },
    ]
  }

  function executeTaskRemoval(tasks: Aria2Task[], action: TaskRemovalAction) {
    const deleteMode = action === 'record' ? null : action
    return perform(() =>
      tasks.length === 1 ? commands.remove(tasks[0].gid, deleteMode) : removeTasksFromQueue(tasks, deleteMode),
    )
  }

  function requestTaskRemoval(tasks: Aria2Task[]) {
    if (!tasks.length || remove || readingRemovalPolicy.current) return
    readingRemovalPolicy.current = true
    void perform(async () => {
      try {
        const policy = await invoke<{ confirm: boolean; action: TaskRemovalAction }>('task_removal_policy')
        if (policy.confirm) {
          setRemovalAction(policy.action)
          setRemove(tasks)
        } else {
          await executeTaskRemoval(tasks, policy.action)
        }
      } finally {
        readingRemovalPolicy.current = false
      }
    }, false)
  }

  async function confirmTaskRemoval(tasks: Aria2Task[], action: TaskRemovalAction) {
    setSavingRemoval(true)
    try {
      await invoke('remember_task_removal', { action })
    } catch (error) {
      notices.notify(t('Could not remember the removal choice.', '未能记住删除方式。') + ' ' + errorText(error), {
        id: 'removal-preference-error',
        tone: 'error',
      })
    } finally {
      setSavingRemoval(false)
    }
    setRemove(null)
    await executeTaskRemoval(tasks, action)
  }

  async function removeTasksFromQueue(list: Aria2Task[], deleteMode: FileDeletionMode | null = null) {
    const result = await invoke<{ failed: { gid: string; message: string }[] }>('aria2_batch_delete_tasks', {
      tasks: list.map((task) => ({ gid: task.gid, deleteMode })),
    })
    if (result.failed.length) {
      notices.notify(
        t(
          'Some tasks could not be removed. ' + result.failed[0]?.message,
          '部分任务未能移除。' + result.failed[0]?.message,
        ),
        { tone: 'error' },
      )
    }
  }

  function confirmTaskCleanup(list: Aria2Task[], title: string) {
    if (!list.length) return
    setConfirmation({
      title: title + ' (' + list.length + ')',
      description: t('Downloaded files will be kept.', '已下载的文件会保留。'),
      action: () => removeTasksFromQueue(list),
    })
  }

  function cleanupActions(list: Aria2Task[]) {
    const failed = list.filter((task) => task.status === 'error')
    const completed = list.filter((task) => task.status === 'complete')
    const stopped = list.filter((task) => ['complete', 'error', 'removed'].includes(task.status))
    return [
      {
        label: t('Clear failed tasks', '清空失败任务'),
        icon: <CircleX size={16} />,
        disabled: !ready || !failed.length,
        danger: true,
        action: () => confirmTaskCleanup(failed, t('Clear failed tasks?', '清空失败任务？')),
      },
      {
        label: t('Clear completed tasks', '清空已完成任务'),
        icon: <CircleCheck size={16} />,
        disabled: !ready || !completed.length,
        danger: true,
        action: () => confirmTaskCleanup(completed, t('Clear completed tasks?', '清空已完成任务？')),
      },
      {
        label: t('Clear stopped tasks', '清空已停止任务'),
        icon: <Square size={16} />,
        disabled: !ready || !stopped.length,
        danger: true,
        action: () =>
          confirmTaskCleanup(
            stopped,
            t('Clear completed, failed and removed tasks?', '清空已完成、失败和已移除的任务？'),
          ),
      },
      {
        label: t('Clean up tasks with missing files', '清理文件缺失任务'),
        icon: <FileX size={16} />,
        disabled: !ready || !stopped.length,
        danger: true,
        action: () =>
          void perform(async () => {
            const missing: Aria2Task[] = []
            for (let offset = 0; offset < stopped.length; offset += 1000) {
              const batch = stopped.slice(offset, offset + 1000)
              const states = await commands.fileStates(batch.map((task) => task.gid))
              missing.push(...batch.filter((task) => states[task.gid] === 'missing'))
            }
            if (missing.length) {
              confirmTaskCleanup(missing, t('Remove tasks with missing files?', '移除文件缺失的任务？'))
            } else {
              notices.notify(t('No tasks with missing files', '没有文件缺失的任务'))
            }
          }, false),
      },
    ]
  }

  function bulkActions() {
    const list = selected
    const confirm = (count: number, title: string, action: () => Promise<unknown>) => () =>
      setConfirmation({ title: title + ' (' + count + ')', action })
    const unfinished = list.filter((task) => matches(task, 'progress'))
    const shared = list.filter(checkTaskIsSharing)
    const recordings = list.filter((task) => task.media?.live === 'true' && task.status === 'active')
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
        label: t('Move to queue', '移至队列'),
        disabled: !ready || !taskQueues.queues.length || !unfinished.length,
        action: () => setQueueDialog({ kind: 'move', gids: unfinished.map((task) => task.gid) }),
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
      ...cleanupActions(list),
      {
        label: t('Delete selected tasks', '删除所选任务'),
        disabled: !list.length,
        danger: true,
        action: () => requestTaskRemoval(list),
      },
    ]
  }

  function statusLabel(task: Aria2Task) {
    const pending = transfers.pending.get(task.gid)
    if (pending) return transferActionLabel(pending, t)
    if (fileStates[task.gid] === 'missing') return t('File missing', '文件缺失')
    if (fileStates[task.gid] === 'inaccessible') return t('File inaccessible', '文件无法访问')
    if (task.selectionPrompt) return t('Choose files', '等待选择文件')
    if (checkTaskIsSharing(task))
      return getTaskSharingKind(task) === 'bt' ? t('Seeding', '做种中') : t('Sharing', '分享中')
    if (task.media?.state === 'awaiting-selection') return t('Select tracks', '等待选择轨道')
    if (waitingForConnection(task)) return t('Waiting for connection', '等待连接')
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
  const queueCleanupActions = cleanupActions(tasks)
  return (
    <ThemeProvider appearance={appearance}>
      <UIProvider locale={chinese ? 'zh-CN' : 'en-US'} toastPosition="top-center">
        <ToastProvider controller={notices}>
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
                    <QueueMenu
                      label={t('Application menu', '应用菜单')}
                      items={[
                        {
                          label: t('New download', '新建下载'),
                          icon: <Plus size={15} />,
                          disabled: !ready,
                          action: openDownload,
                        },
                        {
                          label: t('Settings', '设置'),
                          icon: <SettingsIcon size={15} />,
                          action: () => settings(),
                        },
                        {
                          label: t('Browser extension', '浏览器扩展'),
                          icon: <Puzzle size={15} />,
                          action: () => setPanel('extension'),
                        },
                        { label: t('About', '关于'), icon: <Info size={15} />, action: () => setPanel('about') },
                      ]}
                    />
                  </div>
                }
                windowControls={
                  !config.systemTitleBar && (
                    <div className="desktop-window-actions">
                      <Divider orientation="vertical" inset={6} spacing={4} />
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
              <div className="queue-toolbar">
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
                <div className="task-queue-picker">
                  {taskQueues.queues.length > 0 && (
                    <Select
                      label={t('Queue', '队列')}
                      value={queueFilter}
                      options={[
                        { value: 'all', label: t('All queues', '全部队列') },
                        { value: 'unassigned', label: t('Unassigned', '未分配') },
                        ...taskQueues.queues.map((queue) => ({ value: queue.id, label: queue.name })),
                      ]}
                      onChange={(id) => {
                        setQueueFilter(id)
                        setPage(1)
                        setSelection([])
                      }}
                    />
                  )}
                  <IconButton
                    label={t('Manage queues', '管理队列')}
                    size="small"
                    disabled={!databaseReady}
                    onClick={() => setQueueDialog({ kind: 'manage' })}
                  >
                    <CalendarClock size={16} />
                  </IconButton>
                </div>
                <div className="queue-tools">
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
                  <div className="queue-sort" role="group" aria-label={t('Sort downloads', '任务排序')}>
                    <QueueMenu
                      label={t('Sort by', '排序方式') + ' · ' + sortLabel}
                      icon={<SortIcon size={16} />}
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
                    <Divider orientation="vertical" inset={5} />
                    <IconButton
                      size="small"
                      label={
                        sortDirection === 'asc'
                          ? t('Ascending · switch to descending', '升序 · 切换为降序')
                          : t('Descending · switch to ascending', '降序 · 切换为升序')
                      }
                      onClick={() => {
                        setSortDirection((direction) => (direction === 'asc' ? 'desc' : 'asc'))
                        setPage(1)
                        setSelection([])
                      }}
                    >
                      <DirectionIcon size={15} />
                    </IconButton>
                  </div>

                  <IconButton
                    size="small"
                    label={selecting ? t('Exit selection', '退出选择') : t('Batch select', '批量选择')}
                    aria-pressed={selecting}
                    disabled={!pageTasks.length && !selecting}
                    onClick={() => {
                      setSelecting(!selecting)
                      setSelection([])
                    }}
                  >
                    <ListChecks size={16} />
                  </IconButton>
                  <div className="queue-shortcuts" role="group" aria-label={t('Queue shortcuts', '队列快捷操作')}>
                    <Divider orientation="vertical" inset={6} />
                    <IconButton
                      size="small"
                      label={t('Pause all tasks', '全部暂停')}
                      disabled={
                        !ready || !snapshot.tasks.some((task) => task.status === 'active' || task.status === 'waiting')
                      }
                      onClick={() => void perform(commands.pauseAll)}
                    >
                      <Pause size={16} />
                    </IconButton>
                    <IconButton
                      size="small"
                      label={t('Resume all tasks', '全部恢复')}
                      disabled={!ready || !snapshot.tasks.some((task) => task.status === 'paused')}
                      onClick={() => void perform(commands.resumeAll)}
                    >
                      <Play size={16} />
                    </IconButton>
                    <div className="queue-cleanup-buttons">
                      {queueCleanupActions.map((action) => (
                        <Tooltip key={action.label} content={action.label}>
                          <IconButton
                            size="small"
                            label={action.label}
                            disabled={action.disabled}
                            onClick={action.action}
                          >
                            {action.icon}
                          </IconButton>
                        </Tooltip>
                      ))}
                    </div>
                    <div className="queue-cleanup-menu">
                      <QueueMenu
                        label={t('Clean up tasks', '清理任务')}
                        icon={<Trash2 size={16} />}
                        items={queueCleanupActions}
                      />
                    </div>
                  </div>
                </div>
              </div>
              <FloatingActionBar
                className="selection-dock"
                label={t('Batch actions', '批量操作')}
                open={
                  selecting && !!pageTasks.length && !panel && !taskDialog && !queueDialog && !confirmation && !remove
                }
                style={{ bottom: 'calc(var(--transfer-status-height) + 12px)' }}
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
                        <TableMarkup.Th className="queue-col-size">{t('Size', '大小')}</TableMarkup.Th>
                        <TableMarkup.Th className="queue-col-progress">{t('Progress', '进度')}</TableMarkup.Th>
                        <TableMarkup.Th className="queue-col-speed">{t('Speed', '速度')}</TableMarkup.Th>
                        <TableMarkup.Th className="queue-col-time">{t('Time', '时间')}</TableMarkup.Th>
                        <TableMarkup.Th className="queue-col-status">{t('Status', '状态')}</TableMarkup.Th>
                        <TableMarkup.Th ta="right">{t('Actions', '操作')}</TableMarkup.Th>
                      </TableMarkup.Tr>
                    </TableMarkup.Thead>
                    <TableMarkup.Tbody>
                      {pageTasks.map((task) => {
                        const name = taskName(task)
                        const pct = Math.round(progress(task))
                        const pieces = getDownloadPieces(task)
                        const pieceSummary = pieces
                          ? t('Pieces', '分片') + ' · ' + formatPieceSize(pieces, config.iecSizeUnits)
                          : ''
                        const size = Number(task.totalLength) > 0 ? bytes(task.totalLength, config.iecSizeUnits) : '—'
                        const downloaded = bytes(task.completedLength, config.iecSizeUnits)
                        const sharing = checkTaskIsSharing(task)
                        const active = task.status === 'active'
                        const showProgress =
                          Boolean(pieces) || Number(task.totalLength) > 0 || task.status === 'complete'
                        const showDownload =
                          active && !sharing && !task.selectionPrompt && task.media?.state !== 'awaiting-selection'
                        const showUpload = active && (sharing || Number(task.uploadSpeed) > 0)
                        const downloadRate = showDownload ? bytes(task.downloadSpeed, config.iecSizeUnits) + '/s' : ''
                        const uploadRate = showUpload ? bytes(task.uploadSpeed, config.iecSizeUnits) + '/s' : ''
                        const eta = showDownload ? remaining(task) : '—'
                        const record = historyByTask.get(task.gid)
                        const completedAt =
                          task.status === 'complete' && sort !== 'added-at' ? record?.completed_at : undefined
                        const timestamp = completedAt || addedAt.get(task.gid)
                        const date = timestamp ? new Date(timestamp) : undefined
                        const dateLabel = date && Number.isFinite(date.getTime()) ? rowTime.format(date) : ''
                        const timeLabel = completedAt ? t('Completed at', '完成于') : t('Added at', '添加于')
                        const etaLabel = t('Remaining', '剩余')
                        const briefTime = eta !== '—' ? etaLabel + ' ' + eta : dateLabel
                        const hasRate = Boolean(downloadRate || uploadRate)
                        const sizeLabel = size === '—' && Number(task.completedLength) > 0 ? downloaded : size
                        const primary = primaryAction(task)
                        const pendingAction = transfers.pending.get(task.gid)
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
                                <TaskNameTooltip name={name}>
                                  <button type="button" className="task-file" onClick={() => inspect(task)}>
                                    <FileMark name={name} />
                                    <span>
                                      <strong>{name}</strong>
                                      <small>
                                        {fileTypeLabel(name, t)}
                                        <span className="queue-size-inline"> · {sizeLabel}</span>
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
                                      {pieces && <small className="queue-piece-inline">{pieceSummary}</small>}
                                      {(briefTime || hasRate || (showProgress && task.status !== 'complete')) && (
                                        <small className="queue-transfer-inline">
                                          {showProgress && task.status !== 'complete' && (
                                            <span className="queue-progress-inline">
                                              {pct}%{(hasRate || briefTime) && ' · '}
                                            </span>
                                          )}
                                          {hasRate && (
                                            <span className="queue-speed-inline">
                                              {[downloadRate && '↓ ' + downloadRate, uploadRate && '↑ ' + uploadRate]
                                                .filter(Boolean)
                                                .join(' · ')}
                                              {briefTime && ' · '}
                                            </span>
                                          )}
                                          {briefTime}
                                        </small>
                                      )}
                                    </span>
                                  </button>
                                </TaskNameTooltip>
                              </div>
                            </TableMarkup.Td>
                            <TableMarkup.Td className="queue-col-size queue-metric">
                              <span>{sizeLabel}</span>
                              {task.status !== 'complete' && size !== '—' && Number(task.completedLength) > 0 && (
                                <small>
                                  {downloaded} {t('downloaded', '已下载')}
                                </small>
                              )}
                            </TableMarkup.Td>
                            <TableMarkup.Td className="queue-col-progress queue-metric">
                              {showProgress ? (
                                <div className="queue-progress-cell">
                                  <div className="queue-progress">
                                    <DownloadProgressBar task={task} pieces={pieces} value={pct} label={name} compact />
                                    <span>{pct}%</span>
                                  </div>
                                  {pieces && <small>{pieceSummary}</small>}
                                </div>
                              ) : (
                                '—'
                              )}
                            </TableMarkup.Td>
                            <TableMarkup.Td className="queue-col-speed queue-metric">
                              {downloadRate && (
                                <span className="queue-rate">
                                  <ArrowDown size={12} aria-label={t('Download', '下载')} />
                                  {downloadRate}
                                </span>
                              )}
                              {uploadRate && (
                                <span className="queue-rate">
                                  <ArrowUp size={12} aria-label={t('Upload', '上传')} />
                                  {uploadRate}
                                </span>
                              )}
                              {!downloadRate && !uploadRate && '—'}
                            </TableMarkup.Td>
                            <TableMarkup.Td className="queue-col-time queue-metric">
                              {eta !== '—' ? (
                                <span>
                                  {etaLabel} {eta}
                                </span>
                              ) : dateLabel ? (
                                <Tooltip content={timeLabel + ' ' + date?.toLocaleString()}>
                                  <time dateTime={timestamp} tabIndex={0}>
                                    {dateLabel}
                                  </time>
                                </Tooltip>
                              ) : (
                                '—'
                              )}
                              {eta === '—' && dateLabel && <small>{timeLabel}</small>}
                            </TableMarkup.Td>
                            <TableMarkup.Td className="queue-col-status">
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
                            </TableMarkup.Td>
                            <TableMarkup.Td>
                              <div className="task-actions">
                                <IconButton
                                  size="small"
                                  loading={Boolean(pendingAction)}
                                  label={pendingAction ? transferActionLabel(pendingAction, t) : primary.label}
                                  onClick={primary.run}
                                >
                                  <primary.Icon size={17} />
                                </IconButton>
                                {(task.dir || task.files.some((file) => file.path)) && (
                                  <IconButton
                                    size="small"
                                    label={t('Show in folder', '在文件夹中显示')}
                                    onClick={() => void perform(() => showInFolder(task), false)}
                                  >
                                    <FolderOpen size={17} />
                                  </IconButton>
                                )}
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
            <TransferStatusBar snapshot={snapshot} ready={ready} iec={config.iecSizeUnits} t={t} />
            {usedSettings && (
              <Settings
                open={panel === 'settings'}
                target={settingsTarget}
                onClose={() => setPanel(null)}
                config={config}
                text={t}
                onSave={setConfig}
              />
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
          {queueDialog && (
            <TaskQueuesDialog
              queues={taskQueues}
              dialog={queueDialog}
              initialQueue={queueFilter}
              text={t}
              onSaved={(queues) => {
                setTaskQueues(queues)
                setSelection([])
              }}
              onClose={() => setQueueDialog(undefined)}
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
              onClose={() => setTaskDialog(null)}
              onRename={showRename}
              onMove={async (task) => {
                await moveFile(task)
                await perform(commands.refresh)
              }}
              onRetry={async (task) => {
                await downloadAgain(task)
                setTaskDialog(null)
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
                if (!renaming) setTaskDialog(null)
              }}
              footer={
                <Button
                  disabled={!newName.trim() || renaming}
                  variant="primary"
                  onClick={async () => {
                    setRenaming(true)
                    try {
                      await invoke('rename_completed_file', { gid: rename.gid, name: newName.trim() })
                      setTaskDialog(null)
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
              initialTab={taskDialog?.tab ?? 'general'}
              snapshot={snapshot.tasks.find((t) => t.gid === detail.gid)}
              initial={tasks.find((item) => item.gid === detail.gid) ?? detail}
              history={history.find((item) => item.gid === detail.gid)}
              statusText={statusLabel(tasks.find((item) => item.gid === detail.gid) ?? detail)}
              onLocation={showLocation}
              config={config}
              text={t}
              onClose={() => setTaskDialog(null)}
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
                      void perform(() => exit(0), false)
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
              {confirmation.description && <p>{confirmation.description}</p>}
            </Dialog>
          )}
          {remove && (
            <Dialog
              open
              title={t('Remove download', '移除下载任务')}
              size="small"
              initialFocus={cancelRemoval}
              variant="confirm"
              tone="danger"
              busy={savingRemoval}
              onClose={() => setRemove(null)}
              footer={
                <div className="button-row">
                  <Button
                    ref={cancelRemoval}
                    variant="secondary"
                    disabled={savingRemoval}
                    onClick={() => setRemove(null)}
                  >
                    {t('Cancel', '取消')}
                  </Button>
                  <Button
                    variant="danger"
                    loading={savingRemoval}
                    onClick={() => void confirmTaskRemoval(remove, removalAction)}
                  >
                    {removalLabels[removalAction]}
                  </Button>
                </div>
              }
            >
              {remove.length === 1 ? (
                <div className="remove-task-summary">
                  <FileMark name={taskName(remove[0])} />
                  <div>
                    <strong>{taskName(remove[0])}</strong>
                    <small>
                      {fileTypeLabel(taskName(remove[0]), t)}
                      {Number(remove[0].totalLength) > 0 && ' · ' + bytes(remove[0].totalLength, config.iecSizeUnits)}
                    </small>
                  </div>
                </div>
              ) : (
                <div className="remove-task-summary">
                  <strong>
                    {t('Selected tasks', '所选任务')} · {remove.length}
                  </strong>
                </div>
              )}
              <div className="remove-task-options">
                <RadioGroup
                  label={t('What to remove', '删除范围')}
                  orientation="vertical"
                  value={removalAction}
                  options={taskRemovalActions.map((value) => ({ value, label: removalLabels[value] }))}
                  disabled={savingRemoval}
                  onChange={(value) => {
                    if (isTaskRemovalAction(value)) setRemovalAction(value)
                  }}
                />
              </div>
            </Dialog>
          )}
        </ToastProvider>
      </UIProvider>
    </ThemeProvider>
  )
}
