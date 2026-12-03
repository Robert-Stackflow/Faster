import { useMemo } from 'react'
import { Progress } from '@robert-stackflow/oneui'
import progressStyles from '@robert-stackflow/oneui/Progress.module.css'
import type { Aria2Task } from '@shared/types'
import { pieceGroups, type DownloadPieces } from './downloadPieces'
import { bytes } from './native'

export function formatPieceSize(pieces: DownloadPieces, iec: boolean) {
  return pieces.count + (pieces.length > 0 ? ' × ' + bytes(pieces.length, iec) : '')
}

export function DownloadProgressBar({
  task,
  pieces,
  value,
  label,
  compact = false,
}: {
  task: Aria2Task
  pieces?: DownloadPieces
  value: number
  label: string
  compact?: boolean
}) {
  const count = pieces?.count ?? 0
  const field = pieces?.field ?? ''
  const completed = task.status === 'complete' && !task.bittorrent && !task.ed2k
  const limit = compact ? 24 : 48
  const groups = useMemo(
    () => (completed ? Array<number>(Math.min(count, limit)).fill(1) : pieceGroups(field, count, limit)),
    [completed, count, field, limit],
  )
  if (!groups.length)
    return (
      <Progress
        value={value}
        label={label}
        tone={task.status === 'complete' ? 'success' : task.status === 'error' ? 'error' : 'default'}
      />
    )
  return (
    <div
      className={progressStyles.progress + ' piece-map task-transfer-progress'}
      role="progressbar"
      aria-label={label}
      aria-valuenow={Math.floor(value)}
      data-status={task.status}
    >
      {groups.map((part, index) => (
        <i key={index} style={{ backgroundSize: part * 100 + '% 100%' }} />
      ))}
    </div>
  )
}
