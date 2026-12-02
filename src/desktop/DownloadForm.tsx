import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type FormEvent,
  type Ref,
  type SetStateAction,
} from 'react'
import {
  Button,
  Checkbox,
  Dialog,
  IconButton,
  Input,
  Select,
  Textarea,
  Tooltip,
  useToast,
} from '@robert-stackflow/oneui'
import { Check, Clipboard, Copy, Ellipsis, FolderOpen, Link2, Plus, X } from 'lucide-react'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { open } from '@tauri-apps/plugin-dialog'
import { readFile } from '@tauri-apps/plugin-fs'
import { readText } from '@tauri-apps/plugin-clipboard-manager'
import type { FileCategory } from '@shared/types'
import { encodeBase64, normalizeUriLine, safeFilename } from '@shared/utils/batchHelpers'
import { buildProxyUrlWithCredentials, getDownloadProxy } from '@shared/utils/proxy'
import { appendDownloadLinks, downloadFileName, prepareSources, sourceId } from './downloadSources'
import { DownloadOptions } from './DownloadOptions'
import { TorrentFiles } from './TorrentFiles'
import { FileMark } from './TransferStrip'
import { QueueMenu } from './QueueMenu'
import type { AppConfig, DownloadProbeRecord, TorrentInspection } from '@shared/types'
import { bytes, copyTaskLink, errorText, invoke, type AddSource } from './native'

export type CreatedDownload = { gid: string; name: string }

type Props = {
  config: AppConfig
  text: (english: string, chinese: string) => string
  initial?: AddSource[]
  links: string
  setLinks: Dispatch<SetStateAction<string>>
  contentRef: Ref<HTMLDivElement>
  footerRef: Ref<HTMLElement>
  onClose: () => void
  onSubmitted: (tasks: CreatedDownload[], showProgress: boolean) => void
}

const emptySources: AddSource[] = []

export function DownloadForm({
  config,
  initial = emptySources,
  links,
  setLinks,
  contentRef,
  footerRef,
  text: t,
  onClose,
  onSubmitted,
}: Props) {
  const toast = useToast()
  const [addingLinks, setAddingLinks] = useState(false)
  const linkInput = useRef<HTMLTextAreaElement>(null)
  const form = useRef<HTMLFormElement>(null)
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
  const [fileNames, setFileNames] = useState<Record<string, string | undefined>>({})
  const filenameBeforeEdit = useRef<string | undefined>(undefined)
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
  const remoteTorrents = useRef(new Map<string, Promise<string>>())
  async function torrentPayload(item: Extract<AddSource, { kind: 'torrent' }>) {
    if (item.payload) return item.payload
    const context = item.context
    if (!context) return encodeBase64(await readFile(item.path))
    const key = sourceId(item)
    const pending = remoteTorrents.current.get(key)
    if (pending) return pending
    const downloadProxy = getDownloadProxy(config.proxy)
    const fetch = invoke<number[]>('fetch_remote_bytes', {
      url: context.finalUrl || context.url,
      proxy:
        downloadProxy && config.proxy.mode === 'manual'
          ? buildProxyUrlWithCredentials(config.proxy)
          : (downloadProxy ?? null),
      referer: context.referer,
      cookie: context.cookie,
      userAgent: context.userAgent,
      requestHeaders: context.requestHeaders ?? [],
    }).then((data) => encodeBase64(Uint8Array.from(data)))
    remoteTorrents.current.set(key, fetch)
    try {
      return await fetch
    } catch (error) {
      remoteTorrents.current.delete(key)
      throw error
    }
  }
  async function inspectTorrent(key: string, item: Extract<AddSource, { kind: 'torrent' }>) {
    setInspecting(true)
    setError('')
    try {
      const torrent = await torrentPayload(item)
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
  const listedIds = new Set(listed.map(([id]) => id))
  const fileRows = pending.filter(([id]) => listedIds.has(id) || fileNames[id] !== undefined)
  const single = pending.length === 1 && pending[0][1].kind === 'uri' ? pending[0][1] : undefined
  const hasLinks = Boolean(links.trim())
  const linkEditorVisible =
    addingLinks || invalidLines.length > 0 || (hasLinks ? !single : !initial.length || !visibleCount)
  const compact = Boolean(single && !linkEditorVisible)
  const previewUrl = single && !single.context && /^https?:/i.test(single.uri) ? single.uri : ''
  const observation = preview?.observation.source === previewUrl ? preview : null
  const candidates = useMemo(
    () =>
      [...unique].flatMap(([key, item]) => {
        if (item.kind !== 'uri') return []
        const probe = item.uri === previewUrl ? observation : null
        const { output } = downloadFileName(item, fileNames[key])
        return [
          {
            key,
            path: output || probe?.filename || item.uri,
            mime: item.context?.mime || item.context?.observation?.contentType || probe?.observation.contentType,
            urls: [
              item.uri,
              item.context?.url,
              item.context?.finalUrl,
              item.context?.referer,
              probe?.observation.finalUrl,
            ].filter((s): s is string => Boolean(s)),
          },
        ]
      }),
    [unique, fileNames, observation, previewUrl],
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
    if (fileNames[key] !== undefined) setFileNames((old) => ({ ...old, [key]: undefined }))
    if (item.kind !== 'uri') setPicked((old) => old.filter((p) => p !== item.path))
    else
      setLinks((old) =>
        old
          .split(/\r?\n/)
          .filter((x) => normalizeUriLine(x) !== item.uri)
          .join('\n'),
      )
  }
  function copyLink(uri: string) {
    void copyTaskLink(uri).then(
      () => toast(t('Link copied', '已复制链接'), { id: 'clipboard', tone: 'success' }),
      (failure) => toast(errorText(failure), 'error'),
    )
  }

  async function paste() {
    const value = await readText().catch(() => null)
    if (!value?.trim()) {
      toast(t('Clipboard has no text links.', '剪贴板中没有可粘贴的文本链接。'), 'info')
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
          const torrent = await torrentPayload(item)
          const gid = await invoke<string>('aria2_add_torrent', {
            torrent,
            requestId: item.context?.requestId,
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
          const { output, suggested } = downloadFileName(
            item,
            fileNames[key],
            item.uri === previewUrl ? observation?.filename : undefined,
          )
          if (output) downloadOptions.out = output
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
          created.current.push({ gid, name: downloadOptions.out || suggested || gid })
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

  function editLinks() {
    setAddingLinks(true)
    requestAnimationFrame(() => linkInput.current?.focus())
  }

  const canCollapseLinks = addingLinks && Boolean(single) && !invalidLines.length
  function collapseLinks() {
    setAddingLinks(false)
    form.current?.focus({ preventScroll: true })
  }

  const sourceMenu = (
    <QueueMenu
      label={compact ? t('Download actions', '下载操作') : t('Add source', '添加来源')}
      icon={compact ? <Ellipsis size={16} /> : <Plus size={16} />}
      disabled={busy}
      items={[
        ...(!linkEditorVisible
          ? [
              {
                label: hasLinks ? t('Edit link', '编辑链接') : t('Add link', '添加链接'),
                icon: <Link2 size={15} />,
                action: editLinks,
              },
            ]
          : []),
        ...(compact && single
          ? [
              {
                label: t('Copy download link', '复制下载链接'),
                icon: <Copy size={15} />,
                action: () => copyLink(single.uri),
              },
            ]
          : []),
        { label: t('Paste links', '粘贴链接'), icon: <Clipboard size={15} />, action: () => void paste() },
        {
          label: t('Choose torrent or Metalink files', '添加种子或 Metalink 文件'),
          icon: <FolderOpen size={15} />,
          action: () => void pickMetadataFiles(),
        },
        ...(compact && single
          ? [{ label: t('Remove', '移除'), icon: <X size={15} />, action: () => discard(pending[0][0], single) }]
          : []),
      ]}
    />
  )

  const body = (
    <form
      ref={form}
      className="download-form"
      tabIndex={-1}
      aria-label={t('New download', '新建下载')}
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
        <div ref={contentRef} className="download-fields" data-compact={compact || undefined}>
          <div className="form-stack">
            {!compact && (
              <div className="download-source-heading">
                {linkEditorVisible ? (
                  <label htmlFor="download-links">{t('Download links', '下载链接')}</label>
                ) : (
                  <span>{t('Files', '下载文件')}</span>
                )}
                <div className="download-source-actions">
                  {canCollapseLinks && (
                    <IconButton
                      type="button"
                      size="small"
                      label={t('Collapse links', '收起链接')}
                      onClick={collapseLinks}
                    >
                      <Check size={15} />
                    </IconButton>
                  )}
                  {sourceMenu}
                </div>
              </div>
            )}
            {linkEditorVisible && (
              <Textarea
                id="download-links"
                ref={linkInput}
                placeholder={t('One link per line', '每行一个链接')}
                rows={2}
                value={links}
                onFocus={() => setAddingLinks(true)}
                onKeyDown={(event) => {
                  if (event.key === 'Escape' && canCollapseLinks && !event.nativeEvent.isComposing) {
                    event.preventDefault()
                    collapseLinks()
                  }
                }}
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
            {!!fileRows.length && (
              <ul className="picked-files" aria-label={t('Pending downloads', '待创建清单')}>
                {fileRows.map(([key, item]) => {
                  const source = item.kind !== 'uri' ? item.path : item.uri
                  const sourcePreview = source.length > 180 ? source.slice(0, 177) + '…' : source
                  const probe = source === previewUrl ? observation : null
                  const editable = item.kind === 'uri' && !/^magnet:/i.test(source)
                  const edited = fileNames[key]
                  const file = item.kind === 'uri' ? downloadFileName(item, edited, probe?.filename) : undefined
                  const name =
                    item.kind !== 'uri'
                      ? item.path.split(/[\\/]/).pop() || item.path
                      : file?.output || file?.suggested || item.uri
                  const detail =
                    item.kind !== 'uri'
                      ? item.kind === 'torrent'
                        ? 'BitTorrent'
                        : 'Metalink'
                      : [
                          item.uri.split(':')[0].toUpperCase(),
                          probe?.size != null && bytes(probe.size, config.iecSizeUnits),
                        ]
                          .filter(Boolean)
                          .join(' · ')
                  return (
                    <li key={key}>
                      <FileMark name={name} />
                      <div className="download-source-anchor">
                        {editable ? (
                          <div className="download-source-name">
                            <div className="download-filename">
                              <Input
                                className="download-filename-input"
                                aria-label={t('File name', '文件名')}
                                title={name}
                                placeholder={t('Original file name', '使用原文件名')}
                                autoComplete="off"
                                spellCheck={false}
                                disabled={busy}
                                value={edited ?? file?.suggested ?? ''}
                                onFocus={() => {
                                  filenameBeforeEdit.current = edited
                                }}
                                onChange={(event) => {
                                  const value = event.currentTarget.value
                                  const next = value === file?.suggested ? undefined : value
                                  setFileNames((old) => (old[key] === next ? old : { ...old, [key]: next }))
                                }}
                                onBlur={() => {
                                  setFileNames((old) => {
                                    const value = old[key]
                                    if (value === undefined) return old
                                    const normalized = safeFilename(value.trim()) || undefined
                                    return normalized === value ? old : { ...old, [key]: normalized }
                                  })
                                }}
                                onKeyDown={(event) => {
                                  const composing = event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229
                                  if (event.key === 'Enter' && !event.ctrlKey && !event.metaKey) {
                                    event.preventDefault()
                                    if (!composing) event.currentTarget.blur()
                                  } else if (event.key === 'Escape' && !composing) {
                                    event.preventDefault()
                                    const previous = filenameBeforeEdit.current
                                    setFileNames((old) => (old[key] === previous ? old : { ...old, [key]: previous }))
                                    event.currentTarget.blur()
                                  }
                                }}
                              />
                            </div>
                            <small>{detail}</small>
                          </div>
                        ) : (
                          <Tooltip content={sourcePreview}>
                            <div className="download-source-name" tabIndex={0}>
                              <strong>{name}</strong>
                              <small>{detail}</small>
                            </div>
                          </Tooltip>
                        )}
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
                      {!compact && item.kind === 'uri' && (
                        <IconButton
                          size="small"
                          label={t('Copy download link', '复制下载链接')}
                          onClick={() => copyLink(item.uri)}
                        >
                          <Copy size={14} />
                        </IconButton>
                      )}
                      {compact ? (
                        sourceMenu
                      ) : (
                        <IconButton
                          size="small"
                          type="button"
                          label={t('Remove', '移除')}
                          onClick={() => discard(key, item)}
                        >
                          <X size={14} />
                        </IconButton>
                      )}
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
      <footer ref={footerRef} className="form-actions">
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
