import { useEffect, useMemo, useState } from 'react'
import {
  Badge,
  Button,
  Descriptions,
  Dialog,
  IconButton,
  Placeholder,
  Input,
  Select,
  SidebarNavigation,
  Textarea,
  useToast,
} from '@robert-stackflow/oneui'
import { TransferRecord } from './TransferRecord'
import { DownloadProgressBar, formatPieceSize } from './DownloadProgressBar'
import { getDownloadPieces } from './downloadPieces'
import { TorrentFiles } from './TorrentFiles'
import { TaskOptions, validTaskOptionNumbers } from './TaskOptions'
import type { BtFilePriority } from '@shared/types'
import { FileMark, fileTypeLabel } from './TransferStrip'
import { Copy, FolderOpen, Save } from 'lucide-react'
import { writeText } from '@tauri-apps/plugin-clipboard-manager'
import type { AppConfig, Aria2BtTracker, Aria2Task, HistoryRecord } from '@shared/types'
import { bytes, commands, copyTaskLink, errorText, invoke, progress, taskName } from './native'

type RecaptureStatus = { state: 'waiting' | 'expired' } | { state: 'received'; url: string }

type Props = {
  initial: Aria2Task
  history?: HistoryRecord
  statusText: string
  onLocation: (task: Aria2Task) => void
  initialTab: string
  snapshot?: Aria2Task
  config: AppConfig
  text: (english: string, chinese: string) => string
  onClose: () => void
}

export function TaskDetails({
  initial,
  initialTab,
  snapshot,
  config,
  history,
  statusText,
  onLocation,
  text: t,
  onClose,
}: Props) {
  const [fetched, setTask] = useState(initial)
  const engineOwned = Boolean(snapshot)
  const fullFiles = useMemo(() => new Map(fetched.files.map((file) => [file.index, file])), [fetched.files])
  const task = snapshot
    ? {
        ...fetched,
        status: snapshot.status,
        totalLength: snapshot.totalLength,
        completedLength: snapshot.completedLength,
        numPieces: snapshot.numPieces ?? fetched.numPieces,
        pieceLength: snapshot.pieceLength ?? fetched.pieceLength,
        bitfield: snapshot.bitfield ?? fetched.bitfield,
        downloadSpeed: snapshot.downloadSpeed,
        uploadSpeed: snapshot.uploadSpeed,
        uploadLength: snapshot.uploadLength,
        dir: snapshot.dir || fetched.dir,
        files: snapshot.files.length
          ? snapshot.files.map((file) => {
              const full = fullFiles.get(file.index)
              return full ? { ...full, ...file, uris: file.uris?.length ? file.uris : full.uris } : file
            })
          : fetched.files,
        connections: snapshot.connections,
        selectionPrompt: snapshot.selectionPrompt,
        media: snapshot.media ?? fetched.media,
      }
    : initial
  const [requestedTab, setTab] = useState(initialTab)
  const live = !['error', 'complete', 'removed'].includes(task.status)
  const tabs = [
    { id: 'general', label: t('Overview', '常规') },
    ...(engineOwned && task.media && task.media.tracks?.length
      ? [{ id: 'tracks', label: t('Media tracks', '媒体轨道') }]
      : []),
    { id: 'record', label: t('Transfer information', '传输信息') },
    { id: 'timeline', label: t('Transfer timeline', '传输时间线') },
    ...(engineOwned && live && !task.bittorrent && !task.ed2k ? [{ id: 'options', label: t('Options', '选项') }] : []),
    ...((task.bittorrent || task.ed2k) && live ? [{ id: 'status', label: t('Status', '状态') }] : []),
    ...(task.bittorrent && live
      ? [
          { id: 'peers', label: t('Peers', '节点') },
          { id: 'trackers', label: 'Trackers' },
        ]
      : []),
  ]
  const tab = tabs.some((item) => item.id === requestedTab) ? requestedTab : 'general'
  const [savedOptions, setSavedOptions] = useState<Record<string, string> | null>(null)
  const [optionDraft, setOptionDraft] = useState<Record<string, string>>({})
  const [trackers, setTrackers] = useState('')
  const [peer, setPeer] = useState('')
  const [webSeeds, setWebSeeds] = useState('')
  const sources = [...new Set(task.files.flatMap((file) => file.uris?.map((item) => item.uri) ?? []))]
  const [selected, setSelected] = useState<number[]>([])
  const [priorities, setPriorities] = useState<Record<number, BtFilePriority>>({})
  const [video, setVideo] = useState('best')
  const [audio, setAudio] = useState('best')
  const [subtitle, setSubtitle] = useState('none')
  const [uri, setUri] = useState('')
  const [unverifiedUri, setUnverifiedUri] = useState('')
  const [recaptureId, setRecaptureId] = useState<string>()
  const [receivedCaptureId, setReceivedCaptureId] = useState<string>()
  const [error, setError] = useState('')
  const [working, setWorking] = useState(false)
  useEffect(() => {
    if (!recaptureId) return
    let current = true
    let received = false
    let timer: ReturnType<typeof setTimeout>
    async function poll() {
      try {
        const result = await invoke<RecaptureStatus>('take_link_recapture', { id: recaptureId })
        if (!current) return
        if (result.state === 'waiting') {
          timer = setTimeout(() => void poll(), 750)
        } else {
          setRecaptureId(undefined)
          if (result.state === 'received') {
            received = true
            setReceivedCaptureId(recaptureId)
            setUri(result.url)
            setUnverifiedUri('')
          }
        }
      } catch (failure) {
        if (!current) return
        setRecaptureId(undefined)
        setError(errorText(failure))
      }
    }
    void poll()
    return () => {
      current = false
      clearTimeout(timer)
      if (!received) void invoke('cancel_link_recapture', { id: recaptureId }).catch(() => undefined)
    }
  }, [recaptureId])

  useEffect(() => {
    if (!receivedCaptureId) return
    return () => {
      void invoke('cancel_link_recapture', { id: receivedCaptureId }).catch(() => undefined)
    }
  }, [receivedCaptureId])

  useEffect(() => {
    if (!engineOwned) return
    let current = true
    void commands
      .details(initial.gid)
      .then((loaded) => {
        if (!current) return
        setTask(loaded)
        setSelected(loaded.files.filter((file) => file.selected === 'true').map((file) => Number(file.index)))
      })
      .catch((failure) => {
        if (current) setError(errorText(failure))
      })
    return () => {
      current = false
    }
  }, [initial.gid, engineOwned])

  useEffect(() => {
    let current = true
    setError('')
    if (!engineOwned) return
    const gid = initial.gid
    function report(failure: unknown) {
      if (current) setError(errorText(failure))
    }
    if (tab === 'peers')
      void commands
        .peers(gid)
        .then((values) => {
          if (current) setTask(values)
        })
        .catch(report)
    if (tab === 'trackers')
      void invoke<Aria2BtTracker[]>('aria2_get_bt_trackers', { gid })
        .then((items) => {
          if (current) setTrackers(items.map((item) => item.url).join('\n'))
        })
        .catch(report)
    return () => {
      current = false
    }
  }, [initial.gid, initial.status, tab, engineOwned])

  useEffect(() => {
    if (tab !== 'options' || savedOptions !== null) return
    let current = true
    void commands.getOption(initial.gid).then(
      (values) => {
        if (current) setSavedOptions(values)
      },
      (failure) => {
        if (current) setError(errorText(failure))
      },
    )
    return () => {
      current = false
    }
  }, [initial.gid, savedOptions, tab])

  const toast = useToast()
  async function act(action: () => Promise<unknown>, done = false, message?: string) {
    if (working) return
    setWorking(true)
    setError('')
    try {
      await action()
      if (done) onClose()
      if (message) toast(message, { id: 'clipboard', tone: 'success' })
    } catch (failure) {
      toast(errorText(failure), 'error')
    } finally {
      setWorking(false)
    }
  }

  const path = task.files.find((file) => !!file.path)?.path
  const tracks = task.media?.tracks ?? []
  const percent = Math.round(progress(task))
  const pieces = getDownloadPieces(task)
  const piecesLabel = t('File pieces', '文件分片')
  const label = taskName(task)
  const mediaOptions = (kind: 'video' | 'audio' | 'subtitle') => [
    { value: 'best', label: t('Automatic', '自动选择') },
    { value: 'none', label: t('None', '无') },
    ...tracks
      .filter((track) => track.type === kind || (kind === 'video' && track.type === 'muxed'))
      .map((track) => ({
        value: track.id,
        label:
          [track.height && track.height !== '0' ? track.height + 'p' : '', track.language, track.codec]
            .filter(Boolean)
            .join(' · ') || track.id,
      })),
  ]

  const optionChanges = Object.fromEntries(
    Object.entries(optionDraft).filter(([key, value]) => value !== (savedOptions?.[key] ?? '')),
  )
  const optionsDirty = Object.keys(optionChanges).length > 0
  const invalidOptionNumbers = !validTaskOptionNumbers(optionChanges)

  function saveOptions() {
    if (!savedOptions || !optionsDirty || invalidOptionNumbers) return
    void act(async () => {
      await invoke('aria2_change_option', { gid: task.gid, options: optionChanges })
      setSavedOptions(await commands.getOption(task.gid).catch(() => ({ ...savedOptions, ...optionChanges })))
      setOptionDraft({})
    })
  }
  return (
    <Dialog
      open
      className="desktop-inspector app-dialog"
      title={
        <span className="inspector-title">
          <FileMark name={label} />
          <span>
            <small>
              {t('Task details', '任务详情')} · {fileTypeLabel(label, t)}
            </small>
            <strong>{label}</strong>
          </span>
        </span>
      }
      footer={
        <div className="inspector-footer">
          <Badge>{statusText}</Badge>
          {tab === 'options' ? (
            <div className="button-row">
              {optionsDirty && (
                <Button
                  variant="secondary"
                  size="small"
                  disabled={working}
                  onClick={() => {
                    setOptionDraft({})
                    setError('')
                  }}
                >
                  {t('Discard changes', '放弃修改')}
                </Button>
              )}
              <Button
                variant="primary"
                size="small"
                loading={working}
                disabled={!savedOptions || !optionsDirty || invalidOptionNumbers || working}
                onClick={saveOptions}
              >
                <Save size={15} />
                {t('Save options', '保存选项')}
              </Button>
            </div>
          ) : (
            (path || task.dir) && (
              <Button variant="secondary" size="small" onClick={() => onLocation(task)}>
                <FolderOpen size={15} />
                {t('File location', '文件位置')}
              </Button>
            )
          )}
        </div>
      }
      size="large"
      busy={working}
      onClose={onClose}
    >
      <div className="inspector-layout">
        <div className="inspector-rail">
          <SidebarNavigation
            mode="buttons"
            active={tab}
            items={tabs.map(({ id, label }) => ({ id, path: id, label }))}
            onNavigate={setTab}
          />
        </div>
        <div className="inspector-body detail-stack" key={tab}>
          {tab === 'general' && (
            <>
              <div className="inspector-progress">
                <div>
                  <span>
                    {bytes(task.completedLength, config.iecSizeUnits)} / {bytes(task.totalLength, config.iecSizeUnits)}
                  </span>
                  <strong>{percent}%</strong>
                </div>
                <DownloadProgressBar
                  task={task}
                  pieces={pieces}
                  value={percent}
                  label={t('Download progress', '下载进度')}
                />
                {pieces && (
                  <small className="inspector-piece-summary">
                    {piecesLabel} · {formatPieceSize(pieces, config.iecSizeUnits)}
                  </small>
                )}
              </div>
              {engineOwned && live && !task.media && (
                <dl className="inspector-activity">
                  <div>
                    <dt>{t('Download speed', '下载速度')}</dt>
                    <dd>{bytes(task.downloadSpeed, config.iecSizeUnits)}/s</dd>
                  </div>
                  <div>
                    <dt>{t('Upload speed', '上传速度')}</dt>
                    <dd>{bytes(task.uploadSpeed, config.iecSizeUnits)}/s</dd>
                  </div>
                  <div>
                    <dt>{t('Connections', '连接数')}</dt>
                    <dd>{task.connections}</dd>
                  </div>
                </dl>
              )}
              <Descriptions
                columns={1}
                size="small"
                items={[
                  {
                    key: 'gid',
                    label: t('Task ID', '任务 ID'),
                    children: (
                      <div className="fact-action">
                        <span>{task.gid}</span>
                        <IconButton
                          size="small"
                          label={t('Copy task ID', '复制任务 ID')}
                          onClick={() =>
                            void act(() => writeText(task.gid), false, t('Task ID copied', '任务 ID 已复制'))
                          }
                        >
                          <Copy size={14} />
                        </IconButton>
                      </div>
                    ),
                  },
                  ...(task.dir
                    ? [
                        {
                          key: 'dir',
                          label: t('Save to', '保存位置'),
                          children: (
                            <div className="fact-action">
                              <span>{task.dir}</span>
                              <IconButton
                                size="small"
                                label={t('File location', '文件位置')}
                                onClick={() => onLocation(task)}
                              >
                                <FolderOpen size={15} />
                              </IconButton>
                            </div>
                          ),
                        },
                      ]
                    : []),
                  ...sources.map((source, index) => ({
                    key: 'source-' + index,
                    label: index === 0 ? t('Source', '来源') : t('Mirror', '镜像'),
                    children: (
                      <div className="fact-action">
                        <span>{source}</span>
                        <IconButton
                          size="small"
                          label={t('Copy source', '复制链接')}
                          onClick={() => void act(() => copyTaskLink(source), false, t('Link copied', '已复制链接'))}
                        >
                          <Copy size={14} />
                        </IconButton>
                      </div>
                    ),
                  })),
                  ...(
                    [
                      [t('Added', '添加时间'), history?.added_at ?? history?.created_at],
                      [t('Completed', '完成时间'), history?.completed_at],
                    ] as const
                  ).flatMap(([label, date]) =>
                    date && Number.isFinite(Date.parse(date))
                      ? [{ key: label, label, children: new Date(date).toLocaleString() }]
                      : [],
                  ),
                  ...(task.errorMessage
                    ? [
                        {
                          key: 'failure',
                          label: t('Failure', '失败原因'),
                          children: (
                            <div className="fact-action">
                              <span>{task.errorMessage}</span>
                              <IconButton
                                size="small"
                                label={t('Copy error', '复制错误')}
                                onClick={() =>
                                  void act(
                                    () => writeText(task.errorMessage || ''),
                                    false,
                                    t('Error details copied', '错误详情已复制'),
                                  )
                                }
                              >
                                <Copy size={14} />
                              </IconButton>
                            </div>
                          ),
                        },
                      ]
                    : []),
                ]}
              />
            </>
          )}
          {(tab === 'record' || tab === 'timeline') && (
            <TransferRecord
              view={tab}
              key={task.gid}
              gid={task.gid}
              status={task.status}
              history={history}
              iec={config.iecSizeUnits}
              text={t}
            />
          )}
          {tab === 'status' && (
            <dl className="task-facts">
              <dt>{t('Uploaded', '已上传')}</dt>
              <dd>{bytes(task.uploadLength, config.iecSizeUnits)}</dd>
              <dt>{t('Seeders', '做种数')}</dt>
              <dd>{task.numSeeders || '—'}</dd>
              <dt>{t('Hash', '哈希')}</dt>
              <dd>{task.infoHash || task.ed2k?.hash || '—'}</dd>
              {task.ed2k && (
                <>
                  <dt>{t('Peers', '节点数')}</dt>
                  <dd>{task.ed2k.peerCount || '—'}</dd>
                  <dt>{t('Servers', '服务器数')}</dt>
                  <dd>{task.ed2k.serverCount || '—'}</dd>
                </>
              )}
            </dl>
          )}
          {tab === 'peers' && (
            <div className="detail-stack">
              <div className="directory-field">
                <Input
                  label={t('Peer address', '节点地址')}
                  placeholder="IP:port"
                  value={peer}
                  onChange={(event) => setPeer(event.target.value)}
                />
                <Button
                  variant="secondary"
                  disabled={!peer.trim() || working}
                  onClick={() =>
                    void act(async () => {
                      await invoke('aria2_add_bt_peers', { gid: task.gid, peers: [peer.trim()] })
                      setPeer('')
                      setTask(await commands.peers(task.gid))
                    })
                  }
                >
                  {t('Add peer', '添加节点')}
                </Button>
              </div>
              {(task.peers ?? []).map((item) => (
                <div className="detail-stats" key={item.ip + item.port}>
                  <span>
                    {item.ip}:{item.port}
                  </span>
                  <span>
                    ↓ {bytes(item.downloadSpeed)}/s · ↑ {bytes(item.uploadSpeed)}/s
                  </span>
                </div>
              ))}
            </div>
          )}
          {tab === 'trackers' && (
            <div className="detail-stack">
              <Textarea
                label={t('Tracker URLs', 'Tracker 地址')}
                rows={5}
                value={trackers}
                onChange={(event) => setTrackers(event.target.value)}
              />
              <Button
                variant="secondary"
                disabled={working}
                onClick={() =>
                  void act(() =>
                    invoke('aria2_replace_bt_trackers', {
                      gid: task.gid,
                      trackers: trackers
                        .split(/\r?\n/)
                        .map((line) => line.trim())
                        .filter(Boolean)
                        .map((url, tier) => ({ url, tier })),
                    }),
                  )
                }
              >
                {t('Apply trackers', '应用 Tracker')}
              </Button>
              <Textarea
                label={t('Web seeds', 'Web 种子')}
                rows={3}
                value={webSeeds}
                onChange={(event) => setWebSeeds(event.target.value)}
              />
              <Button
                variant="secondary"
                disabled={working || !webSeeds.trim()}
                onClick={() =>
                  void act(() =>
                    invoke('aria2_replace_bt_web_seeds', {
                      gid: task.gid,
                      webSeeds: webSeeds
                        .split(/\r?\n/)
                        .map((line) => line.trim())
                        .filter(Boolean),
                    }),
                  )
                }
              >
                {t('Apply web seeds', '应用 Web 种子')}
              </Button>
              <Button
                variant="ghost"
                disabled={working}
                onClick={() => void act(() => invoke('aria2_force_bt_recheck', { gid: task.gid }))}
              >
                {t('Recheck files', '重新校验文件')}
              </Button>
            </div>
          )}
          {tab === 'options' &&
            (savedOptions ? (
              <>
                <TaskOptions
                  values={{ ...savedOptions, ...optionDraft }}
                  disabled={working}
                  onChange={(key, value) => setOptionDraft((previous) => ({ ...previous, [key]: value }))}
                  text={t}
                />
                {invalidOptionNumbers && (
                  <p className="form-error" role="alert">
                    {t('Enter valid segment and connection counts.', '请输入有效的分段数和连接数。')}
                  </p>
                )}
              </>
            ) : (
              !error && <p role="status">{t('Loading options…', '正在读取选项…')}</p>
            ))}
          {tab === 'status' && task.bittorrent && live && engineOwned && task.files.length > 0 && (
            <section className="detail-stack">
              <h4>{t('Torrent files', '种子文件')}</h4>
              <TorrentFiles
                files={task.files.map((f) => ({
                  index: Number(f.index),
                  name: f.path.split(/[\\/]/).pop() || f.index,
                  path: f.path || f.index,
                  length: Number(f.length),
                }))}
                selected={selected}
                change={setSelected}
                text={t}
                iec={config.iecSizeUnits}
                priorities={Object.fromEntries(
                  task.files.map((f) => [
                    Number(f.index),
                    priorities[Number(f.index)] || (f.priority === 'off' ? 'normal' : f.priority) || 'normal',
                  ]),
                )}
                setPriority={
                  task.status === 'complete'
                    ? undefined
                    : (index, value) => setPriorities((prev) => ({ ...prev, [index]: value }))
                }
              />
              <Button
                variant="secondary"
                disabled={!selected.length || working || task.status === 'complete'}
                onClick={() =>
                  void act(async () => {
                    if (Object.keys(priorities).length) {
                      const latest = await commands.details(task.gid)
                      const value = latest.files
                        .map(
                          (f) =>
                            f.index +
                            '=' +
                            (priorities[Number(f.index)] ??
                              (selected.includes(Number(f.index)) && f.priority === 'off' ? 'normal' : f.priority) ??
                              'normal'),
                        )
                        .join(',')
                      await invoke('aria2_change_option', { gid: task.gid, options: { 'bt-file-priority': value } })
                    }
                    await invoke('aria2_select_bt_files', { gid: task.gid, indices: selected })
                  }, true)
                }
              >
                {t('Apply file selection', '应用文件选择')}
              </Button>
            </section>
          )}
          {tab === 'status' && task.bittorrent && live && engineOwned && !task.files.length && (
            <Placeholder variant="empty" title={t('Waiting for torrent metadata', '正在等待种子元数据')} />
          )}
          {tab === 'tracks' && task.media && tracks.length > 0 && task.status !== 'complete' && (
            <section className="detail-stack">
              <h4>{t('Media tracks', '媒体轨道')}</h4>
              <div className="track-options">
                <Select label={t('Video', '视频')} options={mediaOptions('video')} value={video} onChange={setVideo} />
                <Select label={t('Audio', '音频')} options={mediaOptions('audio')} value={audio} onChange={setAudio} />
                <Select
                  label={t('Subtitles', '字幕')}
                  options={mediaOptions('subtitle')}
                  value={subtitle}
                  onChange={setSubtitle}
                />
              </div>
              <Button
                variant="secondary"
                disabled={working}
                onClick={() =>
                  void act(
                    () =>
                      invoke('aria2_confirm_media', {
                        gid: task.gid,
                        options: {
                          'media-video': video,
                          'media-audio': audio,
                          'media-subtitle': subtitle,
                          'media-format': config.mediaDefaultFormat,
                        },
                      }),
                    true,
                  )
                }
              >
                {t('Start with these tracks', '使用这些轨道开始下载')}
              </Button>
            </section>
          )}
          {tab === 'general' &&
            engineOwned &&
            !task.bittorrent &&
            !task.ed2k &&
            !task.media &&
            task.files.length === 1 &&
            (task.status === 'error' || task.status === 'paused') && (
              <div className="directory-field">
                <Input
                  label={t('Replacement URL', '新的下载地址')}
                  value={uri}
                  disabled={working}
                  onChange={(event) => {
                    setUri(event.target.value)
                    setReceivedCaptureId(undefined)
                    setUnverifiedUri('')
                  }}
                />
                <Button
                  variant="secondary"
                  disabled={!/^https?:\/\//i.test(uri.trim()) || working}
                  onClick={() =>
                    void act(async () => {
                      const replacement = uri.trim()
                      if (await commands.replaceSource(task.gid, replacement, receivedCaptureId)) onClose()
                      else setUnverifiedUri(replacement)
                    })
                  }
                >
                  {t('Verify and update', '验证并更新')}
                </Button>
                <Button
                  variant="secondary"
                  disabled={working}
                  onClick={() =>
                    recaptureId
                      ? setRecaptureId(undefined)
                      : void act(async () => {
                          const id = await invoke<string>('begin_link_recapture', { gid: task.gid })
                          setReceivedCaptureId(undefined)
                          setRecaptureId(id)
                        })
                  }
                >
                  {recaptureId
                    ? t('Cancel capture', '取消捕获')
                    : t('Recapture from original page', '从原网页重新捕获')}
                </Button>
                {recaptureId && (
                  <p role="status">
                    {t(
                      'Use Faster Connector to select a new link on the original page.',
                      '请在原网页通过 Faster Connector 选择新的链接。',
                    )}
                  </p>
                )}
                {unverifiedUri && (
                  <>
                    <p role="status">
                      {t(
                        'Could not verify the replacement. Your partial file is preserved.',
                        '无法验证新地址，原有的部分文件已保留。',
                      )}
                    </p>
                    <Button
                      variant="secondary"
                      disabled={working}
                      onClick={() =>
                        void act(
                          () =>
                            invoke('create_separate_link_task', {
                              gid: task.gid,
                              uri: unverifiedUri,
                              captureId: receivedCaptureId,
                              dir: task.dir || config.dir,
                            }),
                          true,
                        )
                      }
                    >
                      {t('Create separate task', '创建独立任务')}
                    </Button>
                  </>
                )}
              </div>
            )}
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
        </div>
      </div>
    </Dialog>
  )
}
