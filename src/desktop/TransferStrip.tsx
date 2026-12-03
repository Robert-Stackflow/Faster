import { useEffect, useState } from 'react'
import { Tooltip } from '@robert-stackflow/oneui'
import { ArrowDown, ArrowUp, Download, Upload } from 'lucide-react'
import { fileAppearance } from '@shared/task-ui/fileAppearance'
import type { TaskSnapshot } from '@shared/types'
import { bytes } from './native'
import { rateHistoryDuration, TransferRate, type RateSample } from './TransferRate'
export { fileTypeLabel } from '@shared/task-ui/fileAppearance'

export function FileMark({ name, glyph = false }: { name: string; glyph?: boolean }) {
  const { icon: Icon, kind } = fileAppearance(name)
  if (glyph) return <Icon className={'file-glyph ' + kind} size={16} aria-hidden="true" />
  return (
    <span className="file-mark" data-file-kind={kind} aria-hidden="true">
      <Icon size={21} strokeWidth={1.65} />
    </span>
  )
}
export function TransferStatusBar({
  snapshot,
  ready,
  iec,
  t,
}: {
  snapshot: TaskSnapshot
  ready: boolean
  iec: boolean
  t: (en: string, zh: string) => string
}) {
  const [history, setHistory] = useState<RateSample[]>([])
  const download = Number(snapshot.stat.downloadSpeed) || 0
  const upload = Number(snapshot.stat.uploadSpeed) || 0
  const stat = snapshot.stat
  useEffect(() => {
    if (!ready) {
      setHistory([])
      return
    }
    const time = performance.now()
    const next = { time, download: Number(stat.downloadSpeed) || 0, upload: Number(stat.uploadSpeed) || 0 }
    setHistory((samples) =>
      time - (samples[samples.length - 1]?.time ?? -Infinity) < 400
        ? samples
        : [...samples.filter((sample) => time - sample.time <= rateHistoryDuration), next],
    )
  }, [ready, stat])

  const totals = [
    { title: t('Total downloaded', '累计下载量'), icon: Download, value: snapshot.transferred?.downloaded },
    { title: t('Total uploaded', '累计上传量'), icon: Upload, value: snapshot.transferred?.uploaded },
  ]
  return (
    <footer className="transfer-status-bar" aria-label={t('Transfers', '传输概览')}>
      <div className="transfer-status-speeds">
        <TransferRate
          direction="download"
          title={t('Download speed', '下载速度')}
          icon={ArrowDown}
          value={ready ? download : 0}
          history={history}
          iec={iec}
          t={t}
        />
        <TransferRate
          direction="upload"
          title={t('Upload speed', '上传速度')}
          icon={ArrowUp}
          value={ready ? upload : 0}
          history={history}
          iec={iec}
          t={t}
        />
      </div>
      <dl className="transfer-status-totals">
        {totals.map(({ title, icon: Icon, value }) => (
          <div className="transfer-status-metric" key={title}>
            <dt>
              <Tooltip content={title}>
                <span className="transfer-total-label">
                  <Icon size={14} aria-hidden="true" />
                  <span className="transfer-status-label">{title}</span>
                </span>
              </Tooltip>
            </dt>
            <dd className="transfer-status-value">{value == null ? '—' : bytes(value, iec)}</dd>
          </div>
        ))}
      </dl>
    </footer>
  )
}
