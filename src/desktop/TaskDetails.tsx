import { useEffect, useMemo, useState } from 'react'
import {
  Badge,
  Button,
  Descriptions,
  Dialog,
  IconButton,
  Placeholder,
  Input,
  Progress,
  Select,
  SidebarNavigation,
  Textarea,
} from '@robert-stackflow/oneui'
import { TorrentFiles } from './TorrentFiles'
import type { BtFilePriority } from '@shared/types'
import { FileMark, fileTypeLabel } from './TransferStrip'
import { retryDownload } from './native'
import { Copy, FolderOpen } from 'lucide-react'
import { writeText } from '@tauri-apps/plugin-clipboard-manager'
import type { AppConfig, Aria2BtTracker, Aria2Task, HistoryRecord } from '@shared/types'
import { bytes, commands, errorText, invoke, progress, taskName } from './native'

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
    ...(engineOwned && live && !task.media ? [{ id: 'activity', label: t('Activity', '活动') }] : []),
    ...(engineOwned && task.media && task.media.tracks?.length
      ? [{ id: 'tracks', label: t('Media tracks', '媒体轨道') }]
      : []),
    { id: 'files', label: t('Files', '文件') },
    ...(engineOwned && live && !task.bittorrent && !task.ed2k ? [{ id: 'options', label: t('Options', '选项') }] : []),
    ...(!task.bittorrent && !task.ed2k ? [{ id: 'sources', label: t('Sources', '来源') }] : []),
    ...((task.bittorrent || task.ed2k) && live ? [{ id: 'status', label: t('Status', '状态') }] : []),
    ...(task.bittorrent && live
      ? [
          { id: 'peers', label: t('Peers', '节点') },
          { id: 'trackers', label: 'Trackers' },
        ]
      : []),
  ]
  const tab = tabs.some((item) => item.id === requestedTab) ? requestedTab : 'general'
  const [options, setOptions] = useState<Record<string, string>>({})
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
  const [error, setError] = useState('')
  const [working, setWorking] = useState(false)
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
    if (tab === 'options' && initial.status !== 'error') {
      void commands
        .getOption(gid)
        .then((values) => {
          if (current) setOptions(values)
        })
        .catch(report)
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

  async function act(action: () => Promise<unknown>, done = false) {
    if (working) return
    setWorking(true)
    setError('')
    try {
      await action()
      if (done) onClose()
    } catch (failure) {
      setError(errorText(failure))
    } finally {
      setWorking(false)
    }
  }

  const path = task.files.find((file) => !!file.path)?.path
  const source = task.files.flatMap((file) => file.uris ?? []).find((item) => item.uri)?.uri
  const tracks = task.media?.tracks ?? []
  const percent = Math.round(progress(task))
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

  const optionFields = [
    ['max-download-limit', t('Download limit', '下载限速')],
    ['max-upload-limit', t('Upload limit', '上传限速')],
    ['split', t('Segments', '分段数')],
    ['max-connection-per-server', t('Connections', '连接数')],
    ['all-proxy', t('Proxy address', '代理地址')],
    ['all-proxy-user', t('Proxy username', '代理用户名')],
    ['all-proxy-passwd', t('Proxy password', '代理密码')],
    ['referer', 'Referer'],
    ['user-agent', 'User-Agent'],
    ['header', t('Request headers', '请求头')],
    ['checksum', t('Checksum', '校验值')],
    ['http-user', t('HTTP username', 'HTTP 用户名')],
    ['http-passwd', t('HTTP password', 'HTTP 密码')],
  ]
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
          {(path || task.dir) && (
            <Button variant="secondary" size="small" onClick={() => onLocation(task)}>
              <FolderOpen size={15} />
              {t('File location', '文件位置')}
            </Button>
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
                <Progress
                  value={percent}
                  label={t('Download progress', '下载进度')}
                  tone={task.status === 'error' ? 'error' : task.status === 'complete' ? 'success' : 'default'}
                />
              </div>
              <Descriptions
                columns={1}
                size="small"
                items={[
                  {
                    key: 'gid',
                    label: t('Task ID', '任务 ID'),
                    children: (
                      <div className="fact-action">
                        <code>{task.gid}</code>
                        <IconButton
                          size="small"
                          label={t('Copy task ID', '复制任务 ID')}
                          onClick={() => void act(() => writeText(task.gid))}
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
                  ...(source
                    ? [
                        {
                          key: 'source',
                          label: t('Source', '来源'),
                          children: (
                            <div className="fact-action">
                              <span>{source}</span>
                              <IconButton
                                size="small"
                                label={t('Copy source', '复制链接')}
                                onClick={() => void act(() => writeText(source))}
                              >
                                <Copy size={14} />
                              </IconButton>
                            </div>
                          ),
                        },
                      ]
                    : []),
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
                                onClick={() => void act(() => writeText(task.errorMessage || ''))}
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
          {tab === 'activity' && (
            <dl className="task-facts">
              <dt>{t('Download speed', '下载速度')}</dt>
              <dd>{bytes(task.downloadSpeed, config.iecSizeUnits)}/s</dd>
              <dt>{t('Upload speed', '上传速度')}</dt>
              <dd>{bytes(task.uploadSpeed, config.iecSizeUnits)}/s</dd>
              <dt>{t('Connections', '连接数')}</dt>
              <dd>{task.connections}</dd>
              <dt>{t('Segments', '分段数')}</dt>
              <dd>{task.numPieces || '—'}</dd>
              <dt>{t('Segment size', '分段大小')}</dt>
              <dd>{bytes(task.pieceLength || 0, config.iecSizeUnits)}</dd>
            </dl>
          )}
          {tab === 'files' && (!task.bittorrent || !live || !engineOwned) && (
            <>
              {task.files.length ? (
                <ul className="detail-files">
                  {task.files.map((file) => (
                    <li key={file.index}>
                      <FileMark name={file.path} />
                      <span>{file.path}</span>
                      <small>{bytes(file.length, config.iecSizeUnits)}</small>
                    </li>
                  ))}
                </ul>
              ) : (
                <Placeholder variant="empty" title={t('No files available', '暂无文件')} />
              )}
              {(path || task.dir) && (
                <Button size="small" variant="secondary" onClick={() => onLocation(task)}>
                  <FolderOpen size={15} />
                  {t('File location', '文件位置')}
                </Button>
              )}
              {task.status === 'complete' && (
                <Button
                  size="small"
                  variant="ghost"
                  disabled={working}
                  onClick={() => void act(() => retryDownload(task, 'redownload'), true)}
                >
                  {t('Download again', '重新下载')}
                </Button>
              )}
            </>
          )}
          {tab === 'sources' && (
            <div className="detail-stack">
              {!sources.length && <Placeholder variant="empty" title={t('No recorded sources', '没有已记录的来源')} />}
              {sources.map((source) => (
                <div className="detail-stats" key={source}>
                  <span className="wrap-text">{source}</span>
                  <Button
                    size="small"
                    variant="ghost"
                    aria-label={t('Copy source', '复制链接')}
                    onClick={() => void act(() => writeText(source))}
                  >
                    <Copy size={15} />
                  </Button>
                </div>
              ))}
            </div>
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
          {tab === 'options' && live && (
            <div className="track-options">
              {optionFields.map(([key, title]) => (
                <Input
                  key={key}
                  label={title}
                  value={options[key] ?? ''}
                  type={key.endsWith('passwd') ? 'password' : 'text'}
                  onChange={(event) => setOptions((previous) => ({ ...previous, [key]: event.target.value }))}
                />
              ))}
              <Button
                variant="primary"
                disabled={working}
                onClick={() =>
                  void act(() =>
                    invoke('aria2_change_option', {
                      gid: task.gid,
                      options: Object.fromEntries(
                        optionFields.filter(([key]) => key in options).map(([key]) => [key, options[key]]),
                      ),
                    }),
                  )
                }
              >
                {t('Apply options', '应用选项')}
              </Button>
            </div>
          )}
          {tab === 'files' && task.bittorrent && live && engineOwned && task.files.length > 0 && (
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
          {tab === 'files' && task.bittorrent && live && engineOwned && !task.files.length && (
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
          {(tab === 'options' || tab === 'sources') && !task.bittorrent && !task.media && task.status === 'error' && (
            <div className="directory-field">
              <Input
                label={t('Replacement URL', '新的下载地址')}
                value={uri}
                onChange={(event) => setUri(event.target.value)}
              />
              <Button
                variant="secondary"
                disabled={!/^https?:\/\//i.test(uri.trim()) || working}
                onClick={() => void act(() => commands.replaceSource(task.gid, uri.trim()), true)}
              >
                {t('Update source', '更新地址')}
              </Button>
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
