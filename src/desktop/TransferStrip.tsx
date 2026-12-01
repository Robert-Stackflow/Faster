import { Statistic } from '@robert-stackflow/oneui'
import {
  ArrowDown,
  ArrowUp,
  Download,
  Upload,
  File,
  FileArchive,
  CodeXml,
  AppWindow,
  Sheet,
  FileText,
  Film,
  Disc3,
  Music2,
  Image,
} from 'lucide-react'
import type { TaskSnapshot } from '@shared/types'
import { bytes } from './native'
const fileTypes = [
  {
    kind: 'web',
    en: 'Web file',
    zh: '网页文件',
    icon: CodeXml,
    extensions: ['htm', 'html', 'css', 'xml', 'js', 'jsx', 'json', 'ts', 'tsx'],
  },
  {
    kind: 'app',
    en: 'Application',
    zh: '应用程序',
    icon: AppWindow,
    extensions: ['exe', 'msi', 'msix', 'apk', 'appimage', 'deb', 'rpm', 'pkg'],
  },
  { kind: 'sheet', en: 'Spreadsheet', zh: '电子表格', icon: Sheet, extensions: ['csv', 'xls', 'xlsx', 'ods'] },
  { kind: 'video', en: 'Video', zh: '视频', icon: Film, extensions: ['mp4', 'mkv', 'mov', 'webm', 'avi', 'm3u8'] },
  {
    kind: 'archive',
    en: 'Archive',
    zh: '压缩包',
    icon: FileArchive,
    extensions: ['zip', '7z', 'rar', 'gz', 'xz', 'tar', 'torrent'],
  },
  { kind: 'audio', en: 'Audio', zh: '音频', icon: Music2, extensions: ['mp3', 'flac', 'wav', 'm4a', 'ogg'] },
  {
    kind: 'image',
    en: 'Image',
    zh: '图片',
    icon: Image,
    extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'avif'],
  },
  { kind: 'disk', en: 'Disk image', zh: '磁盘映像', icon: Disc3, extensions: ['iso', 'img', 'dmg'] },
  { kind: 'doc', en: 'Document', zh: '文档', icon: FileText, extensions: ['pdf', 'md', 'doc', 'docx', 'txt', 'epub'] },
]
function classify(name: string) {
  const ext = name.match(/\.([^./\\]+)$/)?.[1]?.toLowerCase()
  return ext ? fileTypes.find((type) => type.extensions.includes(ext)) : undefined
}
export function fileTypeLabel(name: string, t: (en: string, zh: string) => string) {
  const type = classify(name)
  return type ? t(type.en, type.zh) : t('File', '文件')
}
export function FileMark({ name, glyph = false }: { name: string; glyph?: boolean }) {
  const match = classify(name)
  const Icon = match?.icon ?? File
  const kind = match?.kind ?? 'file'
  if (glyph) return <Icon className={'file-glyph ' + kind} size={16} aria-hidden="true" />
  return (
    <span className={'file-mark ' + kind} aria-hidden="true">
      <Icon size={21} strokeWidth={1.65} />
    </span>
  )
}
export function TransferStrip({
  snapshot,
  iec,
  t,
}: {
  snapshot: TaskSnapshot
  iec: boolean
  t: (en: string, zh: string) => string
}) {
  const items = [
    { title: t('Download speed', '下载速度'), icon: ArrowDown, value: snapshot.stat.downloadSpeed, rate: true },
    { title: t('Upload speed', '上传速度'), icon: ArrowUp, value: snapshot.stat.uploadSpeed, rate: true },
    { title: t('Total downloaded', '累计下载量'), icon: Download, value: snapshot.transferred?.downloaded },
    { title: t('Total uploaded', '累计上传量'), icon: Upload, value: snapshot.transferred?.uploaded },
  ]
  return (
    <section className="transfer-strip" aria-label={t('Transfers', '传输概览')}>
      {items.map(({ title, icon: Icon, value, rate }) => {
        const [amount, unit] = value == null ? ['—', ''] : bytes(value, iec).split(' ')
        return (
          <Statistic
            key={title}
            title={
              <span>
                <Icon size={14} />
                {title}
              </span>
            }
            value={amount}
            suffix={unit + (rate ? '/s' : '')}
            animate={false}
          />
        )
      })}
    </section>
  )
}
