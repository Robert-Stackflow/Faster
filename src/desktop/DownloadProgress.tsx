import { getDownloadPieces, type DownloadPieces } from './downloadPieces'
import { DownloadProgressBar, formatPieceSize } from './DownloadProgressBar'
import { useEffect, useRef, useState, type Ref } from 'react'
import { Banner, Button, Select, useToast } from '@robert-stackflow/oneui'
import { ArrowDown, ExternalLink, FolderOpen, Pause, Play, RotateCcw } from 'lucide-react'
import { FileMark } from './TransferStrip'
import { getCurrentWindow, ProgressBarStatus } from '@tauri-apps/api/window'
import { historyRecordToTask } from '@/composables/useTaskLifecycle'
import { resolveTaskFilePath } from '@/composables/useTaskPaths'
import { canRestart, getTaskSharingPhase, resolveOpenTarget } from '@shared/utils/task'
import type { Aria2Task, HistoryRecord } from '@shared/types'
import type { CreatedDownload } from './DownloadForm'
import { bytes, commands, errorText, invoke, progress, remaining, retryDownload } from './native'
import { downloadFailureMessage } from './downloadFailure'
import { trackProgressCompletion } from './progressCompletion'
import { transferActionLabel, useTransferActions, waitingForConnection } from './transferActions'

type Props = {
  tasks: CreatedDownload[]
  iec: boolean
  text: (english: string, chinese: string) => string
  taskbarProgress: boolean
  autoClose: boolean
  contentRef: Ref<HTMLDivElement>
}
const terminal = (status: string) => ['complete', 'error', 'removed'].includes(status)
const finishedDownloading = (task: Aria2Task) => task.status === 'complete' || getTaskSharingPhase(task) === 'active'

async function readProgressTask(gid: string) {
  return commands.details(gid).catch(async (failure) => {
    const record = await invoke<HistoryRecord | null>('history_get_record', { gid })
    if (!record) throw failure
    return historyRecordToTask(record)
  })
}

export function DownloadProgress({ tasks, iec, text: t, taskbarProgress, autoClose, contentRef }: Props) {
  const [gid, select] = useState(tasks[0].gid)
  const [entries, setEntries] = useState(tasks)
  const [pollRevision, setPollRevision] = useState(0)
  const [task, setTask] = useState<Aria2Task>()
  const [error, setError] = useState('')
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  const transfers = useTransferActions(
    task ? [task] : [],
    () => setPollRevision((revision) => revision + 1),
    (failure) => toast(downloadFailureMessage(errorText(failure), t), 'error'),
  )
  const transferAction = task && transfers.pending.get(task.gid)
  const body = useRef<HTMLElement>(null)
  const pieceHistory = useRef(new Map<string, DownloadPieces>())
  useEffect(() => body.current?.focus(), [])

  useEffect(() => {
    let cancelled = false
    let timer: ReturnType<typeof setTimeout>
    let current = gid
    async function poll() {
      try {
        const task = await readProgressTask(current)
        if (cancelled) return
        if (task.followedBy?.[0] && task.followedBy[0] !== current) {
          current = task.followedBy[0]
        } else {
          const pieces = getDownloadPieces(task, pieceHistory.current.get(task.gid))
          if (pieces) pieceHistory.current.set(task.gid, pieces)
          setTask(task)
          setError('')
          if (terminal(task.status)) return
        }
      } catch (failure) {
        if (!cancelled) setError(errorText(failure))
      }
      if (!cancelled) timer = setTimeout(() => void poll(), 750)
    }
    void poll()
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [gid, pollRevision])

  const selectedFinished = !!task && finishedDownloading(task)
  useEffect(() => {
    if (!autoClose || !selectedFinished || busy || transferAction) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    const complete = trackProgressCompletion(entries.map((entry) => entry.gid))

    async function check() {
      try {
        const finished = await complete(async (gid) => {
          const task = await readProgressTask(gid)
          return { finished: finishedDownloading(task), followedBy: task.followedBy }
        }, controller.signal)
        if (finished && !controller.signal.aborted) {
          await getCurrentWindow()
            .close()
            .catch((failure) => {
              if (!controller.signal.aborted) setError(errorText(failure))
            })
          return
        }
      } catch {
        // An unresolved task or transient engine failure must leave the window open.
      }
      if (!controller.signal.aborted) timer = setTimeout(() => void check(), 750)
    }

    void check()
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [autoClose, busy, entries, selectedFinished, transferAction])

  const pct = task?.status === 'complete' ? 100 : task ? progress(task) : 0
  const taskStatus = task?.status
  const measurable = Number(task?.totalLength) > 0 || pct > 0
  useEffect(() => {
    if (!taskbarProgress || !navigator.userAgent.includes('Windows')) return
    const status =
      taskStatus === 'active'
        ? measurable
          ? ProgressBarStatus.Normal
          : ProgressBarStatus.Indeterminate
        : taskStatus === 'paused' && measurable
          ? ProgressBarStatus.Paused
          : ProgressBarStatus.None
    void getCurrentWindow()
      .setProgressBar({ status, progress: Math.round(pct) })
      .catch(() => {})
  }, [taskbarProgress, taskStatus, measurable, pct])
  const active = task?.status === 'active'
  const failed = task?.status === 'error'
  const finished = task && (task.status === 'complete' || getTaskSharingPhase(task) !== null)
  const canOpen =
    finished && Boolean(resolveTaskFilePath(task) || (task.files.length > 1 && task.bittorrent?.info?.name))
  const selectedEntry = entries.find((item) => item.gid === gid) ?? entries[0]
  const pieces = task && pieceHistory.current.get(task.gid)
  const eta = active ? remaining(task) : '—'
  const barLabel = t('Download progress', '下载进度')
  const piecesLabel = t('File pieces', '文件分片')
  const statusLabel =
    taskStatus === 'complete' ? t('Completed', '已完成') : taskStatus === 'removed' ? t('Removed', '已移除') : ''

  async function runAction(action: () => Promise<unknown>) {
    setBusy(true)
    try {
      await action()
    } catch (failure) {
      toast(downloadFailureMessage(errorText(failure), t), 'error')
    } finally {
      setBusy(false)
    }
  }

  async function showInFolder(task: Aria2Task) {
    if (canOpen) {
      const target = await resolveOpenTarget(task)
      if (target && target !== task.dir) {
        try {
          await commands.showInFolder(target)
          return
        } catch (failure) {
          if (!task.dir) throw failure
        }
      }
    }
    if (task.dir) await commands.openPath(task.dir)
  }

  async function retryFailed(task: Aria2Task) {
    const [first, ...others] = await retryDownload(task, 'retry')
    if (!first) throw new Error(t('The download could not be queued.', '下载未能加入队列。'))
    const replacements = [first, ...others].map((nextGid, index) => ({
      gid: nextGid,
      name: others.length ? selectedEntry.name + ' (' + (index + 1) + ')' : selectedEntry.name,
    }))
    setEntries((items) => items.flatMap((item) => (item.gid === gid ? replacements : [item])))
    pieceHistory.current.delete(task.gid)
    setTask(undefined)
    select(first)
    setPollRevision((revision) => revision + 1)
  }

  return (
    <main ref={body} className="download-progress" tabIndex={-1}>
      <div ref={contentRef}>
        <div className="progress-identity">
          <FileMark name={selectedEntry.name} />
          <div>
            {entries.length > 1 ? (
              <Select
                label={t('Download', '下载任务')}
                value={gid}
                onChange={(next) => {
                  if (next === gid) return
                  setTask(undefined)
                  setError('')
                  select(next)
                }}
                disabled={busy || Boolean(transferAction)}
                options={entries.map(({ gid: value, name: label }) => ({ value, label }))}
              />
            ) : (
              <h2>{selectedEntry.name}</h2>
            )}
            {statusLabel && <small>{statusLabel}</small>}
          </div>
          {task && !failed && task.status !== 'removed' && (Number(task.totalLength) > 0 || pct > 0) && (
            <strong className="progress-percent">
              {Math.floor(pct)}
              <small>%</small>
            </strong>
          )}
        </div>
        {task && failed && (
          <div className="progress-failure">
            <Banner tone="danger" variant="soft" title={t('Download failed', '下载失败')} role="alert">
              {downloadFailureMessage(task.errorMessage, t)}
            </Banner>
            {(task.media || canRestart(task)) && (
              <div className="progress-actions">
                <Button size="small" disabled={busy} onClick={() => void runAction(() => retryFailed(task))}>
                  <RotateCcw size={14} />
                  {busy ? t('Retrying…', '正在重试…') : t('Retry', '重试')}
                </Button>
              </div>
            )}
          </div>
        )}
        {task && !failed && task.status !== 'removed' && (
          <>
            <div className="progress-measure">
              <DownloadProgressBar
                task={task}
                pieces={pieces}
                value={pct}
                label={pieces ? barLabel + ' · ' + piecesLabel : barLabel}
              />
              <div className="progress-caption">
                <span className="progress-size">
                  {bytes(task.completedLength, iec)}
                  {!terminal(task.status) && Number(task.totalLength) > 0 && ' / ' + bytes(task.totalLength, iec)}
                </span>
                {pieces && (
                  <span className="progress-pieces">
                    {piecesLabel} · {formatPieceSize(pieces, iec)}
                  </span>
                )}
                <span className="progress-rate" aria-hidden={!active}>
                  <ArrowDown size={13} />
                  {active && bytes(task.downloadSpeed, iec) + '/s'}
                </span>
              </div>
            </div>
            <div className="progress-controls">
              <div className="progress-metadata">
                {transferAction && <span role="status">{transferActionLabel(transferAction, t)}</span>}
                {!transferAction && task.status === 'waiting' && <span>{t('Queued', '排队中')}</span>}
                {!transferAction && task.status === 'paused' && <span>{t('Paused', '已暂停')}</span>}
                {!transferAction && waitingForConnection(task) && (
                  <span>{t('Waiting for connection', '等待连接')}</span>
                )}
                {!transferAction && active && Number(task.connections) > 0 && (
                  <span>
                    {task.connections} {t('connections', '个连接')}
                  </span>
                )}
                {!transferAction && eta !== '—' && (
                  <span>
                    {t('Remaining', '剩余')} {eta}
                  </span>
                )}
              </div>
              <div className="progress-actions">
                {finished && (task.dir || canOpen) && (
                  <Button
                    size="small"
                    variant="secondary"
                    disabled={busy}
                    onClick={() => void runAction(() => showInFolder(task))}
                  >
                    <FolderOpen size={14} />
                    {t('Show in Folder', '在文件夹中显示')}
                  </Button>
                )}
                {canOpen && (
                  <Button
                    size="small"
                    disabled={busy}
                    onClick={() => void runAction(async () => commands.openPath(await resolveOpenTarget(task)))}
                  >
                    <ExternalLink size={14} />
                    {t('Open File', '打开文件')}
                  </Button>
                )}
                {!terminal(task.status) && (
                  <Button
                    size="small"
                    variant="secondary"
                    className="progress-toggle"
                    disabled={busy}
                    loading={Boolean(transferAction)}
                    aria-label={transferAction ? transferActionLabel(transferAction, t) : undefined}
                    onClick={() => {
                      void transfers.run(task.gid, task.status === 'paused' ? 'resume' : 'pause')
                    }}
                  >
                    {task.status === 'paused' ? <Play size={14} /> : <Pause size={14} />}
                    {task.status === 'paused' ? t('Resume', '继续下载') : t('Pause', '暂停下载')}
                  </Button>
                )}
              </div>
            </div>
          </>
        )}
        {!task && !error && <span role="status">{t('Reading progress…', '正在读取进度…')}</span>}
        {error && <p role="alert">{error}</p>}
      </div>
    </main>
  )
}
