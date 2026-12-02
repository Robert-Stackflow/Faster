import { useEffect, useMemo, useRef, useState, type Dispatch, type FormEvent, type SetStateAction } from 'react'
import { Button, Checkbox, Dialog, IconButton, Input, Select, Textarea, Tooltip } from '@robert-stackflow/oneui'
import { Check, Clipboard, Copy, FolderOpen, Plus, X } from 'lucide-react'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { open } from '@tauri-apps/plugin-dialog'
import { readFile } from '@tauri-apps/plugin-fs'
import { readText } from '@tauri-apps/plugin-clipboard-manager'
import type { FileCategory } from '@shared/types'
import { encodeBase64, extractDecodedFilename, normalizeUriLine, safeFilename } from '@shared/utils/batchHelpers'
import { appendDownloadLinks, prepareSources, sourceId } from './downloadSources'
import { DownloadOptions } from './DownloadOptions'
import { TorrentFiles } from './TorrentFiles'
import { FileMark } from './TransferStrip'
import { QueueMenu } from './QueueMenu'
import type { AppConfig, DownloadProbeRecord, TorrentInspection } from '@shared/types'
import { bytes, copyTaskLink, errorText, invoke, type AddSource } from './native'

export type CreatedDownload = { gid: string; name: string }

function CopyDownloadLink({ uri, t, onError }: { uri: string; t: Props['text']; onError: (message: string) => void }) {
  const [copied, setCopied] = useState(false)
  return (
    <IconButton
      type="button"
      size="small"
      label={copied ? t('Link copied', '已复制链接') : t('Copy download link', '复制下载链接')}
      onClick={() =>
        void copyTaskLink(uri).then(
          () => setCopied(true),
          (failure) => onError(errorText(failure)),
        )
      }
    >
      {copied ? <Check size={14} /> : <Copy size={14} />}
    </IconButton>
  )
}

type Props = {
  config: AppConfig
  text: (english: string, chinese: string) => string
  initial?: AddSource[]
  links: string
  setLinks: Dispatch<SetStateAction<string>>
  onClose: () => void
  onSubmitted: (tasks: CreatedDownload[], showProgress: boolean) => void
}

const emptySources: AddSource[] = []

export function DownloadForm({
  config,
  initial = emptySources,
  links,
  setLinks,
  text: t,
  onClose,
  onSubmitted,
}: Props) {
  const [addingLinks, setAddingLinks] = useState(false)
  const [overrideDir, setDirectory] = useState<string | null>(
    config.rememberSaveLocation && config.lastSaveLocation ? config.lastSaveLocation : null,
  )
  const categoryRevision = useRef(0)
  const [chosenCategory, setChosenCategory] = useState<string | null>(null)
  const [choosingCategory, setChoosingCategory] = useState(false)
  function changeDirectory(value: string) {
    categoryRevision.current++
    setChoosingCategory(false)
    setChosenCategory(null)
    setDirectory(value)
  }
  async function chooseCategory(value: string) {
    const revision = ++categoryRevision.current
    const category = config.fileCategories[Number(value)]
    setError('')
    if (value === 'auto') {
      setChosenCategory(null)
      setChoosingCategory(false)
      setDirectory(null)
      return
    }
    if (!category) return
    setChoosingCategory(true)
    try {
      const folder = await invoke<string>('file_category_directory', { category, baseDir: config.dir })
      if (revision === categoryRevision.current) {
        setDirectory(folder)
        setChosenCategory(value)
      }
    } catch (failure) {
      if (revision === categoryRevision.current) setError(errorText(failure))
    } finally {
      if (revision === categoryRevision.current) setChoosingCategory(false)
    }
  }
  const [filename, setFilename] = useState('')
  const [start, setStart] = useState(!config.newTaskStartPaused)
  const [picked, setPicked] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [optionsDraft, setOptionsDraft] = useState<Record<string, string>>({})
  const [error, setError] = useState('')
  const [submitted, setSubmitted] = useState<Set<string>>(() => new Set())
  const created = useRef<CreatedDownload[]>([])
  const [showProgress, setShowProgress] = useState(() => localStorage.getItem('showDownloadProgress') === 'true')
  const busyRef = useRef(false)
  const dismiss = useRef(onClose)
  dismiss.current = onClose
  useEffect(() => {
    const registration = getCurrentWindow().onCloseRequested((event) => {
      event.preventDefault()
      if (!busyRef.current) dismiss.current()
    })
    return () => {
      void registration.then((unlisten) => unlisten()).catch(() => undefined)
    }
  }, [])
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
    [preview, setPreview] = useState<{
      filename: string
      size: number | null
      observation: DownloadProbeRecord
    } | null>(null)
  const {
    pending: unique,
    listed,
    invalidLines,
    invalidInitial,
  } = useMemo(
    () => prepareSources(links, initial, picked, omitted, submitted),
    [links, initial, picked, omitted, submitted],
  )
  const pending = [...unique.entries()],
    visibleCount = pending.length
  const single = pending.length === 1 && pending[0][1].kind === 'uri' ? pending[0][1] : undefined
  const previewUrl = single && !single.context && /^https?:/i.test(single.uri) ? single.uri : ''
  const observation = preview?.observation.source === previewUrl ? preview : null
  const candidates = useMemo(
    () =>
      [...unique].flatMap(([key, item]) =>
        item.kind === 'uri'
          ? [
              {
                key,
                path:
                  (unique.size === 1 && filename.trim()) || item.context?.filename || observation?.filename || item.uri,
                mime:
                  item.context?.mime || item.context?.observation?.contentType || observation?.observation.contentType,
                urls: [
                  item.uri,
                  item.context?.url,
                  item.context?.finalUrl,
                  item.context?.referer,
                  observation?.observation.finalUrl,
                ].filter((s): s is string => Boolean(s)),
              },
            ]
          : [],
      ),
    [unique, filename, observation],
  )
  const [routing, setRouting] = useState<{
    inputs: typeof candidates
    matches: Map<string, FileCategory>
    error?: string
  }>()
  const classify = config.fileCategoryEnabled && overrideDir === null && candidates.length > 0
  useEffect(() => {
    if (!classify) return
    let active = true
    const timer = setTimeout(() => {
      void invoke<(FileCategory | null)[]>('preview_file_categories', {
        candidates,
        categories: config.fileCategories,
        baseDir: config.dir,
      })
        .then((results) => {
          if (!active) return
          const matches = new Map<string, FileCategory>()
          results.forEach((rule, index) => {
            if (rule) matches.set(candidates[index].key, rule)
          })
          setRouting({ inputs: candidates, matches })
        })
        .catch((reason) => {
          if (active) setRouting({ inputs: candidates, matches: new Map(), error: errorText(reason) })
        })
    }, 120)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [classify, candidates, config.fileCategories, config.dir])
  const matches = classify && routing?.inputs === candidates ? routing.matches : undefined
  const routeError = classify && routing?.inputs === candidates ? routing.error : undefined
  const routingPending = classify && !matches
  const directory = overrideDir ?? ((pending.length === 1 && matches?.get(pending[0][0])?.directory) || config.dir)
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
      void invoke<{ filename: string; size: number | null; observation: DownloadProbeRecord }>('preview_download', {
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
    if (item.kind !== 'uri') setPicked((old) => old.filter((p) => p !== item.path))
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
    setLinks((previous) => appendDownloadLinks(previous, value))
  }

  async function pickFolder() {
    try {
      const result = await open({ directory: true, multiple: false, defaultPath: directory || undefined })
      if (typeof result === 'string') changeDirectory(result)
    } catch (failure) {
      setError(errorText(failure))
    }
  }

  async function pickMetadataFiles() {
    try {
      const result = await open({
        multiple: true,
        filters: [{ name: 'BitTorrent / Metalink', extensions: ['torrent', 'meta4'] }],
      })
      if (Array.isArray(result)) setPicked((previous) => [...new Set([...previous, ...result])])
    } catch (failure) {
      setError(errorText(failure))
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busyRef.current || inspecting || choosingCategory || routingPending || routeError) return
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
        if (item.kind === 'metalink') {
          const metalink = encodeBase64(await readFile(item.path))
          const gids = await invoke<string[]>('aria2_add_metalink', { metalink, options })
          for (const gid of gids) created.current.push({ gid, name: item.path.split(/[\\/]/).pop() || gid })
        } else if (item.kind === 'torrent') {
          const torrent = item.payload || encodeBase64(await readFile(item.path))
          const gid = await invoke<string>('aria2_add_torrent', {
            torrent,
            options: {
              ...options,
              'bt-save-metadata': 'true',
              ...(choices[key] ? { 'select-file': choices[key].join(',') } : {}),
            },
          })
          created.current.push({ gid, name: item.path.split(/[\\/]/).pop() || gid })
        } else {
          const ctx = item.context
          const downloadOptions = { ...options }
          const name = (unique.size === 1 && filename.trim()) || ctx?.filename
          if (name) downloadOptions.out = safeFilename(name)
          downloadOptions.dir = overrideDir?.trim() ?? matches?.get(key)?.directory ?? config.dir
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
          const gid = await invoke<string>('aria2_add_uri', {
            uris: [item.uri],
            options: {
              ...downloadOptions,
              ...(downloadOptions.header ? { header: downloadOptions.header.split(/\r?\n/).filter(Boolean) } : {}),
            },
            requestId: ctx?.requestId,
            observation:
              ctx?.observation ?? (preview?.observation?.source === item.uri ? preview.observation : undefined),
          })
          created.current.push({ gid, name: downloadOptions.out || extractDecodedFilename(item.uri) || gid })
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
      onSubmitted(created.current, showProgress)
    }
  }

  const body = (
    <form
      className="download-form"
      onKeyDown={(event) => {
        if (event.defaultPrevented || pick) return
        if (
          event.key === 'Escape' &&
          !busyRef.current &&
          !document.querySelector('[aria-expanded="true"][role="combobox"]')
        ) {
          event.preventDefault()
          onClose()
        } else if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
          event.preventDefault()
          event.currentTarget.requestSubmit()
        }
      }}
      onSubmit={(event) => void submit(event)}
    >
      <div className="download-scroll">
        <div className="download-fields">
          <div className="form-stack">
            <div className="download-source-heading">
              <label htmlFor="download-links">
                {visibleCount && initial.length && !addingLinks && !links
                  ? t('Files', '下载文件')
                  : t('Download links', '下载链接')}
              </label>
              <QueueMenu
                label={t('Add source', '添加来源')}
                icon={<Plus size={16} />}
                items={[
                  ...(!addingLinks && initial.length && visibleCount && !links
                    ? [
                        {
                          label: t('Add link', '添加链接'),
                          icon: <Plus size={15} />,
                          action: () => setAddingLinks(true),
                        },
                      ]
                    : []),
                  { label: t('Paste links', '粘贴链接'), icon: <Clipboard size={15} />, action: () => void paste() },
                  {
                    label: t('Choose torrent or Metalink files', '添加种子或 Metalink 文件'),
                    icon: <FolderOpen size={15} />,
                    action: () => void pickMetadataFiles(),
                  },
                ]}
              />
            </div>
            {(!initial.length || !visibleCount || addingLinks || links) && (
              <Textarea
                id="download-links"
                placeholder={t('One link per line', '每行一个链接')}
                rows={2}
                value={links}
                onChange={(e) => setLinks(e.target.value)}
              />
            )}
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
            {!!listed.length && (
              <ul className="picked-files" aria-label={t('Pending downloads', '待创建清单')}>
                {listed.map(([key, item]) => {
                  const source = item.kind !== 'uri' ? item.path : item.uri
                  const sourcePreview = source.length > 180 ? source.slice(0, 177) + '…' : source
                  const name =
                    item.kind !== 'uri'
                      ? item.path.split(/[\\/]/).pop() || item.path
                      : preview?.filename || item.context?.filename || extractDecodedFilename(item.uri) || item.uri
                  return (
                    <li key={key}>
                      <FileMark name={name} />
                      <div className="download-source-anchor">
                        <Tooltip content={sourcePreview}>
                          <div className="download-source-name" tabIndex={0}>
                            <strong>{name}</strong>
                            <small>
                              {item.kind !== 'uri'
                                ? item.kind === 'torrent'
                                  ? 'BitTorrent'
                                  : 'Metalink'
                                : [
                                    item.uri.split(':')[0].toUpperCase(),
                                    preview?.size != null && bytes(preview.size, config.iecSizeUnits),
                                  ]
                                    .filter(Boolean)
                                    .join(' · ')}
                            </small>
                          </div>
                        </Tooltip>
                      </div>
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
                      {item.kind === 'uri' && <CopyDownloadLink uri={item.uri} t={t} onError={setError} />}
                      <IconButton
                        size="small"
                        type="button"
                        label={t('Remove', '移除')}
                        onClick={() => discard(key, item)}
                      >
                        <X size={14} />
                      </IconButton>
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
          <section className="download-destination">
            <div className="download-source-heading">
              <label htmlFor="download-directory">{t('Save to', '保存位置')}</label>
              {free !== null && (
                <small>
                  {t('Available space', '可用空间')} · {bytes(free, config.iecSizeUnits)}
                </small>
              )}
            </div>
            {matches &&
              [...matches].map(([key, rule]) => (
                <small key={key}>
                  {pending.length > 1 && candidates.find((entry) => entry.key === key)?.path + ' · '}
                  {rule.builtIn
                    ? config.fileCategories.find((category) => category.label === rule.label)?.directory
                    : rule.label}
                  {pending.length > 1 && ' · ' + rule.directory}
                </small>
              ))}
            {routeError && (
              <small role="alert" className="form-error">
                {routeError}
              </small>
            )}
            {config.fileCategoryEnabled && config.fileCategories.length > 0 && (
              <Select
                label={t('Category', '分类')}
                value={chosenCategory ?? (overrideDir === null ? 'auto' : 'custom')}
                options={[
                  { value: 'auto', label: t('Automatic category', '自动分类') },
                  ...(overrideDir !== null && chosenCategory === null
                    ? [{ value: 'custom', label: t('Custom folder', '自定义目录') }]
                    : []),
                  ...config.fileCategories.map((rule, index) => ({
                    value: String(index),
                    label: rule.builtIn ? rule.directory : rule.label,
                  })),
                ]}
                onChange={(value) => {
                  if (value !== 'custom') void chooseCategory(value)
                }}
              />
            )}
            <div className="directory-field">
              <Input
                id="download-directory"
                value={directory}
                onChange={(event) => changeDirectory(event.target.value)}
                required
              />
              <Button variant="secondary" type="button" onClick={() => void pickFolder()}>
                <FolderOpen size={16} /> {t('Browse', '浏览')}
              </Button>
            </div>
          </section>
          <DownloadOptions
            single={!!single}
            filename={filename}
            onFilename={setFilename}
            options={optionsDraft}
            onOption={(key, value) => setOptionsDraft((prev) => ({ ...prev, [key]: value }))}
            defaultFormat={config.mediaDefaultFormat}
            text={t}
          />
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
        </div>
      </div>
      <footer className="form-actions">
        <div className="button-row">
          <Checkbox label={t('Start now', '立即开始')} checked={start} onChange={setStart} />
          <Checkbox
            label={t('Show progress', '显示进度')}
            checked={showProgress}
            onChange={(value) => {
              setShowProgress(value)
              localStorage.setItem('showDownloadProgress', String(value))
            }}
          />
        </div>
        <div className="button-row">
          <Button
            variant="primary"
            type="submit"
            loading={busy}
            disabled={
              inspecting ||
              choosingCategory ||
              routingPending ||
              Boolean(routeError) ||
              visibleCount === 0 ||
              !directory.trim()
            }
          >
            {t('Create download', '创建下载')}
            {visibleCount > 1 ? ' · ' + visibleCount : ''}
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
  return (
    <>
      {body}
      {picker}
    </>
  )
}
