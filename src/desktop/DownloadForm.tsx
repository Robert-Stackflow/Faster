import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Button, Checkbox, Dialog, Input, Select, Textarea } from '@robert-stackflow/oneui'
import { Clipboard, FolderOpen, Plus, X } from 'lucide-react'
import { open } from '@tauri-apps/plugin-dialog'
import { readFile } from '@tauri-apps/plugin-fs'
import { readText } from '@tauri-apps/plugin-clipboard-manager'
import { resolveDownloadDir } from '@shared/utils/fileCategory'
import { encodeBase64, normalizeUriLine, normalizeUriLines, safeFilename } from '@shared/utils/batchHelpers'
import { prepareSources, sourceId } from './downloadSources'
import { TorrentFiles } from './TorrentFiles'
import type { AppConfig, TorrentInspection } from '@shared/types'
import { bytes, errorText, invoke, type AddSource } from './native'

type Props = {
  config: AppConfig
  text: (english: string, chinese: string) => string
  initial?: AddSource[]
  onClose: () => void
  onSubmitted: () => void
  standalone?: boolean
}

export function DownloadForm({ config, initial = [], text: t, onClose, onSubmitted, standalone }: Props) {
  const [links, setLinks] = useState('')
  const [directory, setDirectory] = useState(
    config.rememberSaveLocation && config.lastSaveLocation ? config.lastSaveLocation : config.dir,
  )
  const [filename, setFilename] = useState('')
  const [start, setStart] = useState(!config.newTaskStartPaused)
  const [picked, setPicked] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [advanced, setAdvanced] = useState(false)
  const [optionsDraft, setOptionsDraft] = useState<Record<string, string>>({})
  const [error, setError] = useState('')
  const [submitted, setSubmitted] = useState<Set<string>>(() => new Set())
  const busyRef = useRef(false)
  const [pick, setPick] = useState<{ key: string; info: TorrentInspection; selected: number[] } | null>(null)
  const [choices, setChoices] = useState<Record<string, number[]>>({})
  const [inspecting, setInspecting] = useState(false)
  async function inspectTorrent(key: string, item: Extract<AddSource, { kind: 'torrent' }>) {
    setInspecting(true)
    setError('')
    try {
      const torrent = item.payload || encodeBase64(await readFile(item.path))
      const info = await invoke<TorrentInspection>('aria2_inspect_torrent', { torrent })
      setPick({ key, info, selected: choices[key] ?? info.files.map((f) => Number(f.index)) })
    } catch (e) {
      setError(errorText(e))
    } finally {
      setInspecting(false)
    }
  }
  const [omitted, setOmitted] = useState<Set<string>>(() => new Set())
  const [free, setFree] = useState<number | null>(null),
    [preview, setPreview] = useState<{ filename: string; size: number | null } | null>(null)
  const { pending: unique, invalidLines, invalidInitial } = prepareSources(links, initial, picked, omitted, submitted)
  const pending = [...unique.entries()],
    visibleCount = pending.length
  const single = pending.length === 1 && pending[0][1].kind === 'uri' ? pending[0][1] : undefined
  const previewUrl = single && !single.context && /^https?:/i.test(single.uri) ? single.uri : ''
  useEffect(() => {
    let active = true
    setFree(null)
    const timer = setTimeout(() => {
      if (directory.trim())
        void invoke<number | null>('disk_free_space', { path: directory.trim() })
          .then((v) => {
            if (active) setFree(v)
          })
          .catch(() => undefined)
    }, 350)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [directory])
  useEffect(() => {
    setPreview(null)
    if (!previewUrl) return
    let active = true,
      started = false
    const id = crypto.randomUUID()
    const timer = setTimeout(() => {
      started = true
      void invoke<{ filename: string; size: number | null }>('preview_download', {
        request: { id, url: previewUrl, options: optionsDraft },
      })
        .then((v) => {
          if (active) setPreview(v)
        })
        .catch(() => undefined)
    }, 500)
    return () => {
      active = false
      clearTimeout(timer)
      if (started) void invoke('cancel_download_preview', { id }).catch(() => undefined)
    }
  }, [previewUrl, optionsDraft])
  function discard(key: string, item: AddSource) {
    setOmitted((old) => new Set([...old, key]))
    if (item.kind === 'torrent') setPicked((old) => old.filter((p) => p !== item.path))
    else
      setLinks((old) =>
        old
          .split(/\r?\n/)
          .filter((x) => normalizeUriLine(x) !== item.uri)
          .join('\n'),
      )
  }
  async function paste() {
    const value = await readText().catch(() => null)
    if (!value?.trim()) {
      setError(t('Clipboard has no text links.', '剪贴板中没有可粘贴的文本链接。'))
      return
    }
    setError('')
    setLinks((previous) => [...new Set(normalizeUriLines(previous + '\n' + value))].join('\n'))
  }

  async function pickFolder() {
    try {
      const result = await open({ directory: true, multiple: false, defaultPath: directory || undefined })
      if (typeof result === 'string') setDirectory(result)
    } catch (failure) {
      setError(errorText(failure))
    }
  }

  async function pickTorrents() {
    try {
      const result = await open({ multiple: true, filters: [{ name: 'BitTorrent', extensions: ['torrent'] }] })
      if (Array.isArray(result)) setPicked((previous) => [...new Set([...previous, ...result])])
    } catch (failure) {
      setError(errorText(failure))
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busyRef.current || inspecting) return
    if (!unique.size || !directory.trim()) return
    const options: Record<string, string> = { dir: directory.trim(), pause: String(!start) }
    for (const [key, value] of Object.entries(optionsDraft)) {
      if (value.trim()) options[key] = value.trim()
    }
    if (options.split && (!/^\d+$/.test(options.split) || Number(options.split) < 1 || Number(options.split) > 64)) {
      setError(t('Use between 1 and 64 segments.', '分段数须为 1 到 64。'))
      return
    }
    busyRef.current = true
    setBusy(true)
    setError('')
    const failures: string[] = []
    const succeeded: string[] = []
    for (const [key, item] of unique) {
      try {
        if (item.kind === 'torrent') {
          const torrent = item.payload || encodeBase64(await readFile(item.path))
          await invoke('aria2_add_torrent', {
            torrent,
            options: {
              ...options,
              'bt-save-metadata': 'true',
              ...(choices[key] ? { 'select-file': choices[key].join(',') } : {}),
            },
          })
        } else {
          const ctx = item.context
          const downloadOptions = { ...options }
          const name = (unique.size === 1 && filename.trim()) || ctx?.filename
          if (name) downloadOptions.out = safeFilename(name)
          if (config.fileCategoryEnabled && directory.trim() === config.dir) {
            downloadOptions.dir = await resolveDownloadDir(name || item.uri, config.dir, true, config.fileCategories, {
              urls: [item.uri, ctx?.referer ?? ''],
            })
          }
          if (!downloadOptions['media-format']) downloadOptions['media-format'] = config.mediaDefaultFormat
          if (config.mediaSelectBeforeDownload && /\.(?:m3u8|mpd)(?:[?#]|$)/i.test(item.uri)) {
            downloadOptions['media-pause-after-probe'] = 'true'
          }
          if (ctx?.referer) downloadOptions.referer = ctx.referer
          if (ctx?.userAgent) downloadOptions['user-agent'] = ctx.userAgent
          const headers = (ctx?.requestHeaders ?? [])
            .filter(({ name, value }) => /^[\w-]+$/.test(name) && !/[\r\n]/.test(value))
            .map(({ name, value }) => name + ': ' + value)
          if (ctx?.cookie && !/[\r\n]/.test(ctx.cookie) && !headers.some((header) => /^cookie:/i.test(header))) {
            headers.push('Cookie: ' + ctx.cookie)
          }
          if (headers.length) downloadOptions.header = [downloadOptions.header, ...headers].filter(Boolean).join('\n')
          await invoke('aria2_add_uri', { uris: [item.uri], options: downloadOptions, requestId: ctx?.requestId })
        }
        succeeded.push(key)
      } catch (failure) {
        failures.push(
          (item.kind === 'uri' ? item.context?.filename || item.uri : item.path) + ' · ' + errorText(failure),
        )
      }
    }
    busyRef.current = false
    setBusy(false)
    if (failures.length || invalidLines.length || invalidInitial.length) {
      setSubmitted((previous) => new Set([...previous, ...succeeded]))
      setError(
        [
          succeeded.length
            ? t('Created', '已创建') +
              ' ' +
              succeeded.length +
              ' · ' +
              t('Correct the remaining items and retry.', '请修正剩余项目后重试。')
            : '',
          ...failures,
        ]
          .filter(Boolean)
          .join('\n'),
      )
    } else {
      onSubmitted()
    }
  }

  const body = (
    <form
      className="download-form"
      onKeyDown={(event) => {
        if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
          event.preventDefault()
          event.currentTarget.requestSubmit()
        }
      }}
      onSubmit={(event) => void submit(event)}
    >
      <div className="form-stack">
        <Textarea
          label={t('Download links', '下载链接')}
          placeholder={t('One link per line', '每行一个链接')}
          rows={3}
          value={links}
          onChange={(e) => setLinks(e.target.value)}
        />
        <div className="button-row">
          <Button type="button" size="small" variant="ghost" onClick={() => void paste()}>
            <Clipboard size={14} />
            {t('Paste links', '粘贴链接')}
          </Button>
          <Button type="button" size="small" variant="secondary" onClick={() => void pickTorrents()}>
            <Plus size={14} />
            {t('Choose torrent files', '添加种子文件')}
          </Button>
        </div>
        {invalidLines.map((line) => (
          <small className="form-error" key={line}>
            {t('Invalid link on line', '无效链接所在行')} {line}
          </small>
        ))}
        {invalidInitial.map((item) => (
          <div className="button-row" key={sourceId(item)}>
            <small className="form-error">
              {t('Invalid link', '无效链接')} · {item.kind === 'uri' && item.uri}
            </small>
            <Button type="button" variant="ghost" onClick={() => discard(sourceId(item), item)}>
              {t('Remove', '移除')}
            </Button>
          </div>
        ))}
        {!!pending.length && (
          <ul className="picked-files" aria-label={t('Pending downloads', '待创建清单')}>
            {pending.map(([key, item]) => (
              <li key={key}>
                <span>
                  {item.kind === 'torrent' ? item.path : preview?.filename || item.context?.filename || item.uri}
                </span>
                <small>
                  {item.kind === 'torrent'
                    ? 'BitTorrent'
                    : preview?.size != null
                      ? bytes(preview.size, config.iecSizeUnits)
                      : item.uri.split(':')[0].toUpperCase()}
                </small>
                {item.kind === 'torrent' && (
                  <Button
                    type="button"
                    size="small"
                    variant="ghost"
                    disabled={busy || inspecting}
                    onClick={() => void inspectTorrent(key, item)}
                  >
                    {t('Select files', '选文件')}
                    {choices[key] ? ' · ' + choices[key].length : ''}
                  </Button>
                )}
                <Button
                  variant="ghost"
                  size="small"
                  type="button"
                  aria-label={t('Remove', '移除')}
                  onClick={() => discard(key, item)}
                >
                  <X size={14} />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="directory-field">
        <Input
          label={t('Save to', '保存位置')}
          value={directory}
          onChange={(event) => setDirectory(event.target.value)}
          required
        />
        <Button variant="secondary" type="button" onClick={() => void pickFolder()}>
          <FolderOpen size={16} /> {t('Browse', '浏览')}
        </Button>
      </div>
      {free !== null && (
        <small>
          {t('Available space', '可用空间')} · {bytes(free, config.iecSizeUnits)}
        </small>
      )}
      {single && (
        <Input
          label={t('File name (optional)', '文件名（可选）')}
          value={filename}
          onChange={(event) => setFilename(event.target.value)}
        />
      )}
      <Button variant="ghost" type="button" aria-expanded={advanced} onClick={() => setAdvanced((value) => !value)}>
        {advanced ? t('Hide advanced options', '收起高级选项') : t('Advanced options', '高级选项')}
      </Button>
      {advanced && (
        <div className="download-advanced">
          <Select
            label={t('Media format', '媒体封装')}
            value={optionsDraft['media-format'] || config.mediaDefaultFormat}
            options={[
              { value: 'mp4', label: 'MP4' },
              { value: 'mkv', label: 'MKV' },
            ]}
            onChange={(value) => setOptionsDraft((previous) => ({ ...previous, 'media-format': value }))}
          />
          {[
            ['split', t('Segments', '分段数')],
            ['max-connection-per-server', t('Connections per server', '服务器连接数')],
            ['max-download-limit', t('Download limit', '下载限速')],
            ['max-upload-limit', t('Upload limit', '上传限速')],
            ['all-proxy', t('Proxy address', '代理地址')],
            ['all-proxy-user', t('Proxy username', '代理用户名')],
            ['all-proxy-passwd', t('Proxy password', '代理密码')],
            ['referer', 'Referer'],
            ['user-agent', 'User-Agent'],
            ['checksum', t('Checksum', '校验值')],
            ['http-user', t('HTTP username', 'HTTP 用户名')],
            ['http-passwd', t('HTTP password', 'HTTP 密码')],
          ].map(([key, label]) => (
            <Input
              key={key}
              label={label}
              value={optionsDraft[key] ?? ''}
              type={key.endsWith('passwd') ? 'password' : 'text'}
              onChange={(event) => setOptionsDraft((previous) => ({ ...previous, [key]: event.target.value }))}
            />
          ))}
          <Textarea
            label={t('Request headers', '请求头')}
            rows={3}
            value={optionsDraft.header ?? ''}
            onChange={(event) => setOptionsDraft((previous) => ({ ...previous, header: event.target.value }))}
          />
        </div>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <footer className="form-actions">
        <Checkbox label={t('Start now', '立即开始')} checked={start} onChange={setStart} />
        <div className="button-row">
          <Button variant="secondary" type="button" onClick={onClose} disabled={busy}>
            {t('Cancel', '取消')}
          </Button>
          <Button
            variant="primary"
            type="submit"
            loading={busy}
            disabled={inspecting || visibleCount === 0 || !directory.trim()}
          >
            {t('Create download', '创建下载')}
            {visibleCount ? ' · ' + visibleCount : ''}
          </Button>
        </div>
      </footer>
    </form>
  )

  const picker = pick && (
    <Dialog
      open
      size="large"
      title={pick.info.name}
      onClose={() => setPick(null)}
      footer={
        <Button
          variant="primary"
          disabled={!pick.selected.length}
          onClick={() => {
            setChoices((prev) => ({ ...prev, [pick.key]: pick.selected }))
            setPick(null)
          }}
        >
          {t('Confirm selection', '确认选择')}
        </Button>
      }
    >
      <TorrentFiles
        files={pick.info.files.map((f) => ({
          name: f.path.split(/[\\/]/).pop() || f.index,
          index: Number(f.index),
          path: f.path,
          length: Number(f.length),
        }))}
        selected={pick.selected}
        change={(selected) => setPick({ ...pick, selected })}
        iec={config.iecSizeUnits}
        text={t}
      />
    </Dialog>
  )
  return standalone ? (
    <>
      {body}
      {picker}
    </>
  ) : (
    <Dialog
      open
      onClose={() => {
        if (!busy) onClose()
      }}
      title={t('New download', '新建下载')}
      size="large"
      busy={busy}
    >
      {body}
      {picker}
    </Dialog>
  )
}
