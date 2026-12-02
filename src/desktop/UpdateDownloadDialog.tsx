import { Dialog, Progress } from '@robert-stackflow/oneui'
import { useDesktopLabels } from './localization'
import { bytes } from './native'
import type { UpdateDownloadProgress } from './updateDownload'

export function UpdateDownloadDialog({
  version,
  transfer,
  locale,
  iec,
}: {
  version: string
  transfer: UpdateDownloadProgress | 'installing'
  locale: string
  iec: boolean
}) {
  const label = useDesktopLabels(locale)
  const installing = transfer === 'installing'
  const title = installing
    ? (label('preferences.installing') ?? 'Installing…')
    : (label('preferences.download-update') ?? 'Download Update')
  const percent =
    !installing && transfer.total ? Math.min(100, (100 * transfer.downloaded) / transfer.total) : undefined
  return (
    <Dialog open busy size="small" title={title} onClose={() => undefined}>
      <div className="product-update">
        <div className="product-update-detail">
          <strong>Faster {version}</strong>
          {!installing && (
            <span>
              {percent === undefined ? '' : Math.floor(percent) + '% · '}
              {bytes(transfer.downloaded, iec)}
              {transfer.total ? ' / ' + bytes(transfer.total, iec) : ''}
            </span>
          )}
        </div>
        <Progress label={title} value={percent} />
      </div>
    </Dialog>
  )
}
