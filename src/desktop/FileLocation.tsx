import { useState } from 'react'
import { Button, Dialog, IconButton, MenuItem, Placeholder } from '@robert-stackflow/oneui'
import { Check, Copy, FolderInput, FolderOpen, ExternalLink, Pencil, RotateCcw } from 'lucide-react'
import { writeText } from '@tauri-apps/plugin-clipboard-manager'
import type { Aria2Task } from '@shared/types'
import { canRestart } from '@shared/utils/task'
import { bytes, commands, errorText } from './native'
import { QueueMenu, type QueueAction } from './QueueMenu'
import { fileTypeLabel, FileMark } from './TransferStrip'

export function canMoveDownload(task: Aria2Task) {
  return ['active', 'waiting', 'paused'].includes(task.status) && !task.media && !task.ed2k
}

type Props = {
  task: Aria2Task
  state?: string
  engineOwned: boolean
  iec: boolean
  text: (en: string, zh: string) => string
  onClose: () => void
  onRename: (task: Aria2Task) => void
  onMove: (task: Aria2Task) => Promise<void>
  onRetry: (task: Aria2Task) => Promise<void>
}
export function FileLocation({ task, state, engineOwned, iec, text: t, onClose, onRename, onMove, onRetry }: Props) {
  const files = task.files.filter((f) => f.path)
  const [index, setIndex] = useState(files[0]?.index)
  const selected = files.find((f) => f.index === index) ?? files[0]
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const unavailable = state === 'missing' || state === 'inaccessible'
  const dir = selected?.path.match(/^(.*[\\/])[^\\/]+$/)?.[1] || task.dir
  async function run(fn: () => Promise<unknown>) {
    setBusy(true)
    setError('')
    try {
      await fn()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  const single = task.files.length === 1
  const canOpen = task.status === 'complete' && selected && (!unavailable || !single)
  const canDownloadAgain =
    state === 'missing' && (task.status === 'complete' || task.status === 'removed') && canRestart(task)
  const name = selected?.path.split(/[\\\\/]/).pop() || ''
  const actions: QueueAction[] = []
  if (canOpen)
    actions.push({
      label: t('Open file', '打开文件'),
      icon: <ExternalLink size={16} />,
      action: () => void run(() => commands.openPath(selected.path)),
    })
  if (unavailable && dir)
    actions.push({
      label: t('Open directory', '打开目录'),
      icon: <FolderOpen size={16} />,
      action: () => void run(() => commands.openPath(dir)),
    })
  if (selected)
    actions.push({
      label: t('Copy file path', '复制文件路径'),
      icon: <Copy size={16} />,
      action: () => void run(() => writeText(selected.path)),
    })
  if (single && canOpen)
    actions.push({ label: t('Rename file', '重命名文件'), icon: <Pencil size={16} />, action: () => onRename(task) })
  if (engineOwned && canMoveDownload(task))
    actions.push({
      label: t('Move download', '移动下载'),
      icon: <FolderInput size={16} />,
      action: () => void run(() => onMove(task)),
    })
  return (
    <Dialog
      open
      title={t('File location', '文件位置')}
      className="file-location app-dialog"
      onClose={onClose}
      busy={busy}
      footer={
        <div className="location-footer">
          {actions.length > 0 && <QueueMenu label={t('File actions', '文件操作')} disabled={busy} items={actions} />}
          {canDownloadAgain ? (
            <Button disabled={busy} onClick={() => void run(() => onRetry(task))}>
              <RotateCcw size={15} />
              {t('Download again', '重新下载')}
            </Button>
          ) : (
            <Button
              variant="primary"
              disabled={busy || (!dir && (unavailable || !selected))}
              onClick={() =>
                void run(() =>
                  selected && !unavailable ? commands.showInFolder(selected.path) : commands.openPath(dir),
                )
              }
            >
              <FolderOpen size={15} />
              {t('Show in folder', '在文件夹中显示')}
            </Button>
          )}
        </div>
      }
    >
      {selected && (
        <div className="location-identity">
          <FileMark name={name} />
          <div>
            <strong>{name}</strong>
            <small>
              {fileTypeLabel(name, t)} · {bytes(selected.length, iec)}
            </small>
          </div>
        </div>
      )}
      {dir && (
        <div className="location-path">
          <FolderOpen size={18} />
          <span className="location-directory">
            <small>{t('Directory', '保存目录')}</small>
            {dir}
          </span>
          <IconButton
            size="small"
            label={t('Copy directory', '复制目录')}
            onClick={() => void run(() => writeText(dir))}
          >
            <Copy size={15} />
          </IconButton>
        </div>
      )}
      {unavailable && (
        <p className="form-error">
          {state === 'missing'
            ? t('A recorded file is missing.', '有文件已不在记录的位置。')
            : t('Cannot access the recorded location.', '无法访问记录的文件位置。')}
        </p>
      )}
      {files.length !== 1 && (
        <div className="location-files" role="group" aria-label={t('Task files', '任务文件')}>
          {files.map((file) => {
            const name = file.path.split(/[\\/]/).pop() || file.path
            return (
              <MenuItem
                key={file.index}
                label={name}
                title={file.path}
                icon={<FileMark name={name} glyph />}
                meta={bytes(file.length, iec)}
                as={files.length === 1 ? 'div' : 'button'}
                selected={files.length > 1 && file.index === selected?.index}
                aria-pressed={files.length > 1 ? file.index === selected?.index : undefined}
                trailing={files.length > 1 && file.index === selected?.index ? <Check size={14} /> : undefined}
                onClick={
                  files.length > 1
                    ? () => {
                        setIndex(file.index)
                        setError('')
                      }
                    : undefined
                }
              />
            )
          })}
          {!files.length && <Placeholder variant="empty" title={t('No file paths yet', '暂未取得文件路径')} />}
        </div>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </Dialog>
  )
}
