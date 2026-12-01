import { useEffect, useState } from 'react'
import { Banner, Button, Descriptions, Timeline, type DescriptionItem } from '@robert-stackflow/oneui'
import type { DownloadProbeRecord, HistoryRecord } from '@shared/types'
import { bytes, errorText, invoke } from './native'

type RecordData = {
  addedAt: string
  startedMs: number | null
  finishedMs: number | null
  events: { time: number; state: string; bytes: number }[]
  resumeCount: number
  resumeOffset: number | null
  request: { probe?: DownloadProbeRecord; sources: string[]; options: Record<string, string | string[]> } | null
}
type Props = {
  view: 'record' | 'timeline'
  gid: string
  status: string
  history?: HistoryRecord
  iec: boolean
  text: (english: string, chinese: string) => string
}

function displayUrl(raw: string, reveal: boolean) {
  if (reveal || !raw) return raw
  try {
    const url = new URL(raw)
    if (!(url.username || url.password || url.search || url.hash)) return raw
    if (url.username || url.password) {
      url.username = '•••'
      url.password = ''
    }
    if (url.search) url.search = '?…'
    if (url.hash) url.hash = '#…'
    return url.toString()
  } catch {
    return raw.includes('@') ? '•••@' + raw.split('@').pop() : raw
  }
}

export function TransferRecord({ view, gid, status, history, iec, text: t }: Props) {
  const [record, setRecord] = useState<RecordData | null>()
  const [error, setError] = useState('')
  const [reveal, setReveal] = useState(false)
  useEffect(() => {
    let live = true
    setRecord(undefined)
    setError('')
    setReveal(false)
    void invoke<RecordData | null>('history_transfer_details', { gid })
      .then((value) => {
        if (live) setRecord(value)
      })
      .catch((e) => {
        if (live) setError(errorText(e))
      })
    return () => {
      live = false
    }
  }, [gid, status])
  if (error) return <p role="alert">{error}</p>
  if (record === undefined) return <p role="status">{t('Loading transfer information…', '正在读取传输信息…')}</p>
  if (view === 'timeline') {
    const states: Record<string, string> = {
      active: t('Downloading', '传输中'),
      paused: t('Paused', '已暂停'),
      waiting: t('Queued', '排队中'),
      error: t('Failed', '失败'),
      complete: t('Completed', '已完成'),
      removed: t('Removed', '已移除'),
    }
    return (
      <Timeline
        label={t('Transfer timeline', '传输时间线')}
        emptyText={t('No transfer events recorded.', '暂无传输事件记录。')}
        items={(record?.events ?? []).map((event, index) => {
          const date = new Date(event.time)
          return {
            key: String(index),
            title: states[event.state] ?? event.state,
            time: date.toLocaleString(),
            dateTime: date.toISOString(),
            description: t('Downloaded', '已下载') + ' ' + bytes(event.bytes, iec),
            status: event.state === 'complete' ? 'success' : event.state === 'error' ? 'error' : 'default',
          }
        })}
      />
    )
  }
  const req = record?.request
  const opts = req?.options ?? {}
  const added = record?.addedAt || history?.added_at || history?.created_at
  const start = record?.startedMs
  const finish = record?.finishedMs ?? (history?.completed_at ? Date.parse(history.completed_at) : null)
  const origin = start ?? (added ? Date.parse(added) : NaN)
  const lines = (Array.isArray(opts.header) ? opts.header : [opts.header || ''])
    .flatMap((line) => line.split(/\r?\n/))
    .filter(Boolean)
  const rows: [string, string][] = []
  const date = (label: string, value?: number | string | null) => {
    if (value != null && Number.isFinite(new Date(value).getTime()))
      rows.push([label, new Date(value).toLocaleString()])
  }
  date(t('Added', '创建时间'), added)
  date(t('Started', '开始传输'), start)
  date(t('Finished', '结束时间'), finish)
  if (finish != null && finish >= origin) {
    const seconds = Math.floor((finish - origin) / 1000)
    rows.push([
      start ? t('Elapsed (including pauses)', '传输耗时（含暂停）') : t('Time since creation', '创建至结束'),
      [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
        .map((n) => String(n).padStart(2, '0'))
        .join(':'),
    ])
  }
  if (record?.events.length && finish != null) {
    const activeMs = record.events.reduce(
      (sum, event, i, events) =>
        event.state === 'active' ? sum + Math.max(0, (events[i + 1]?.time ?? finish) - event.time) : sum,
      0,
    )
    if (start != null)
      rows.push([
        t('Active transfer time', '实际传输时长'),
        (activeMs / 1000).toLocaleString(undefined, { maximumFractionDigits: 1 }) + ' s',
      ])
  }
  if (record) rows.push([t('Observed resumes', '已记录的续传'), String(record.resumeCount)])
  if (record?.resumeOffset != null)
    rows.push([t('Last resume offset', '最近续传位置'), bytes(record.resumeOffset, iec)])
  const requestRows: [string, string][] = []
  let hasPrivateValues = false
  function addPrivateRow(label: string, original: string, masked: string) {
    if (original !== masked) hasPrivateValues = true
    requestRows.push([label, reveal ? original : masked])
  }
  if (req) {
    for (const [key, label] of [
      ['user-agent', 'User-Agent'],
      ['referer', 'Referer'],
      ['all-proxy', t('Proxy', '代理')],
      ['http-proxy', 'HTTP proxy'],
      ['https-proxy', 'HTTPS proxy'],
      ['ftp-proxy', 'FTP proxy'],
      ['no-proxy', 'No proxy'],
      ['split', t('Requested segments', '配置分段数')],
      ['max-connection-per-server', t('Connections per server', '单服务器连接上限')],
      ['max-download-limit', t('Download limit', '下载限速')],
      ['max-upload-limit', t('Upload limit', '上传限速')],
      ['checksum', t('Checksum', '校验值')],
      ['continue', t('Continue partial files', '允许断点续传')],
    ]) {
      if (!opts[key]) continue
      const value = String(opts[key])
      if (key.includes('proxy') || key === 'referer') addPrivateRow(label, value, displayUrl(value, false))
      else requestRows.push([label, value])
    }
    if (!['all-proxy', 'http-proxy', 'https-proxy', 'ftp-proxy'].some((key) => opts[key]))
      requestRows.push([t('Proxy', '代理'), t('No proxy configured', '未配置代理')])
    if (req.probe) {
      const probe = req.probe
      requestRows.push([t('HTTP probe', 'HTTP 探测'), [probe.status, probe.contentType].filter(Boolean).join(' · ')])
      if (probe.finalUrl && probe.finalUrl !== req.sources[0])
        addPrivateRow(t('Redirect destination', '重定向目标'), probe.finalUrl, displayUrl(probe.finalUrl, false))
      requestRows.push([
        t('Server supports resuming', '服务器支持续传'),
        probe.resumable === 'true'
          ? t('Yes', '是')
          : probe.resumable === 'false'
            ? t('No', '否')
            : t('Unknown', '未知'),
      ])
    }
    if (req.sources.length)
      addPrivateRow(
        t('Submitted URLs', '提交的链接'),
        req.sources.join('\n'),
        req.sources.map((x) => displayUrl(x, false)).join('\n'),
      )
    if (lines.length)
      addPrivateRow(
        t('Request headers', '请求头'),
        lines.join('\n'),
        lines
          .map((line) =>
            /^(accept(?:-language|-encoding)?|user-agent|content-type|range):/i.test(line)
              ? line
              : line.replace(/:.*/, ': •••'),
          )
          .join('\n'),
      )
  }
  return (
    <section className="transfer-record">
      {rows.length > 0 && <Descriptions columns={1} size="small" items={descriptionItems(rows)} />}
      {req ? (
        <>
          <header className="record-request-heading">
            <h3>{t('Request settings', '请求与配置')}</h3>
            {hasPrivateValues && (
              <Button variant="ghost" size="small" aria-pressed={reveal} onClick={() => setReveal(!reveal)}>
                {reveal ? t('Hide private values', '隐藏敏感值') : t('Show original values', '显示原始值')}
              </Button>
            )}
          </header>
          <Descriptions columns={1} size="small" items={descriptionItems(requestRows)} />
        </>
      ) : (
        <Banner tone="neutral" variant="soft" compact>
          {t('No request snapshot was recorded for this task.', '此任务没有保存请求快照。')}
        </Banner>
      )}
    </section>
  )
}

function descriptionItems(rows: [string, string][]): DescriptionItem[] {
  return rows.map(([label, value]) => ({ key: label, label, children: <span>{value}</span> }))
}
