import { useEffect, useState } from 'react'
import { Tooltip } from '@robert-stackflow/oneui'
import {
  ArrowDown,
  ArrowUp,
  Download,
  Upload,
  AppWindow,
  Binary,
  BookOpen,
  Braces,
  Captions,
  CodeXml,
  Database,
  Disc3,
  File,
  FileArchive,
  FileBadge,
  FileCode2,
  FileImage,
  FileKey2,
  FileText,
  Film,
  FolderGit2,
  Image,
  ListMusic,
  Music2,
  Network,
  Package,
  Presentation,
  ScrollText,
  Settings2,
  Sheet,
  Smartphone,
  Terminal,
  Type,
  type LucideIcon,
} from 'lucide-react'
import type { TaskSnapshot } from '@shared/types'
import { bytes } from './native'
import { rateHistoryDuration, TransferRate, type RateSample } from './TransferRate'
type FileType = { kind: string; en: string; zh: string; icon: LucideIcon }
function fileType(kind: string, en: string, zh: string, icon: LucideIcon, extensions: string) {
  return { kind, en, zh, icon, extensions }
}

const fileTypes = [
  fileType('web', 'Web page', '网页', CodeXml, 'htm html xhtml'),
  fileType(
    'web',
    'Source code',
    '源代码',
    FileCode2,
    'js mjs cjs jsx ts tsx css scss less vue svelte py rb go rs java kt c h cpp hpp cs swift php lua',
  ),
  fileType('web', 'Structured data', '结构化数据', Braces, 'json jsonl ndjson xml yaml yml toml'),
  fileType('web', 'Configuration', '配置文件', Settings2, 'ini cfg conf env properties'),
  fileType('app', 'Script', '命令脚本', Terminal, 'sh bash zsh ps1 cmd bat'),
  fileType('app', 'Windows application', 'Windows 应用程序', AppWindow, 'exe com'),
  fileType(
    'app',
    'Installer',
    '安装包',
    Package,
    'msi msp msix msixbundle appx appxbundle deb rpm pkg flatpak snap appimage',
  ),
  fileType('app', 'Android package', 'Android 应用包', Smartphone, 'apk aab apks xapk apkm'),
  fileType('app', 'iOS application', 'iOS 应用包', Smartphone, 'ipa'),
  fileType('disk', 'Disk image', '磁盘映像', Disc3, 'iso img dmg vhd vhdx vdi vmdk qcow2'),
  fileType(
    'archive',
    'Archive',
    '压缩包',
    FileArchive,
    'zip 7z rar gz bz bz2 xz zst lz lz4 lzma tar tgz tbz2 txz cab cpio',
  ),
  fileType('archive', 'BitTorrent metadata', 'BT 种子', Network, 'torrent'),
  fileType('video', 'Video', '视频', Film, 'mp4 m4v mkv mov webm avi wmv flv mpeg mpg m2ts mts vob ogv 3gp'),
  fileType('video', 'Media playlist', '媒体播放列表', ListMusic, 'm3u m3u8 mpd pls xspf'),
  fileType('video', 'Subtitles', '字幕', Captions, 'srt ass ssa vtt sub lrc'),
  fileType('audio', 'Audio', '音频', Music2, 'mp3 flac wav m4a ogg opus aac wma alac aiff ape mid midi'),
  fileType('image', 'Image', '图片', Image, 'png apng jpg jpeg jfif webp gif avif bmp tif tiff heic heif ico raw dng'),
  fileType('image', 'Vector artwork', '矢量图', FileImage, 'svg svgz eps ai'),
  fileType('doc', 'PDF document', 'PDF 文档', FileBadge, 'pdf'),
  fileType('doc', 'Document', '文字文档', FileText, 'doc docx docm odt rtf pages wps'),
  fileType('doc', 'Text file', '文本文件', ScrollText, 'txt md markdown rst log'),
  fileType('doc', 'E-book', '电子书', BookOpen, 'epub mobi azw azw3 fb2 djvu'),
  fileType('sheet', 'Spreadsheet', '电子表格', Sheet, 'csv tsv xls xlsx xlsm xlsb ods numbers'),
  fileType('web', 'Presentation', '演示文稿', Presentation, 'ppt pptx pptm pps ppsx odp key'),
  fileType('sheet', 'Database', '数据库', Database, 'db sqlite sqlite3 sql mdb accdb'),
  fileType('doc', 'Font', '字体', Type, 'ttf otf woff woff2 ttc eot'),
  fileType('disk', 'Signature or certificate', '签名或证书', FileKey2, 'sig asc cert crt cer pem p12 pfx'),
  fileType('disk', 'Binary file', '二进制文件', Binary, 'bin dat dll so dylib wasm'),
  fileType('web', 'Source patch', '代码补丁', FolderGit2, 'patch diff'),
]
const typesByExtension = new Map<string, FileType>()
for (const type of fileTypes) {
  for (const extension of type.extensions.split(' ')) typesByExtension.set(extension, type)
}

function classify(name: string) {
  // Signed URLs can contain dots in the query, and local filenames can contain a hash.
  const path = /^[a-z]+:\/\/\S/i.test(name) ? name.split(/[?#]/, 1)[0] : name
  const ext = path.match(/\.([a-z0-9]+)$/i)?.[1].toLowerCase()
  return ext ? typesByExtension.get(ext) : undefined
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
