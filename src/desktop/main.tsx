import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Button, IconButton, Placeholder, ThemeProvider, UIProvider } from '@robert-stackflow/oneui'
import { ArrowDownToLine, ArrowUpRight, Pause, Play, X } from 'lucide-react'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow'
import { emit } from '@tauri-apps/api/event'
import type { AppConfig, TaskSnapshot } from '@shared/types'
import {
  bytes,
  commands,
  errorText,
  fromInputs,
  invoke,
  observe,
  progress,
  taskName,
  readConfig,
  type AddInputs,
  type AddSource,
} from './native'
import { Desktop } from './Desktop'
import { DownloadForm } from './DownloadForm'
import '@robert-stackflow/oneui/styles/themes.css'
import '@robert-stackflow/oneui/styles/base.css'
import './desktop.css'

function useText(config: AppConfig) {
  const chinese = (config.locale === 'auto' ? navigator.language : config.locale).toLowerCase().startsWith('zh')
  return {
    chinese,
    text: (english: string, localized: string) => (chinese ? localized : english),
  }
}

function AddWindow({ config }: { config: AppConfig }) {
  const { chinese, text } = useText(config)
  const [sources, setSources] = useState<AddSource[]>([])
  const [error, setError] = useState('')
  const [formId, setFormId] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    const report = (failure: unknown) => {
      if (!controller.signal.aborted) setError(errorText(failure))
    }
    function receive(batch: AddInputs) {
      if (controller.signal.aborted) return
      const incoming = fromInputs(batch)
      if (!incoming.length && !batch.manual) return
      setSources((previous) => [...previous, ...incoming])
      void invoke('add_window_present', { animate: false }).catch(report)
    }
    async function start() {
      await observe<AddInputs>('add-window:inputs', receive, controller.signal)
      receive(await invoke<AddInputs>('add_window_attach'))
    }
    void start().catch(report)
    return () => controller.abort()
  }, [])

  async function dismiss(submitted: boolean) {
    try {
      const queued = await invoke<AddInputs>('add_window_detach')
      setSources(fromInputs(queued))
      setFormId((value) => value + 1)
      if (submitted) await emit('add-window:submitted')
      if (queued.manual || fromInputs(queued).length) {
        await invoke('add_window_present', { animate: false })
      } else {
        await invoke('add_window_leave')
      }
    } catch (failure) {
      setError(errorText(failure))
    }
  }

  return (
    <ThemeProvider theme="minimal" mode={config.theme === 'auto' ? 'system' : config.theme}>
      <UIProvider locale={chinese ? 'zh-CN' : 'en-US'}>
        <section className="standalone-download">
          <header data-tauri-drag-region>
            <h1>{text('New download', '新建下载')}</h1>
            <Button variant="ghost" aria-label={text('Close', '关闭')} onClick={() => void dismiss(false)}>
              <X size={18} />
            </Button>
          </header>
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          <DownloadForm
            key={formId}
            config={config}
            text={text}
            initial={sources}
            standalone
            onClose={() => void dismiss(false)}
            onSubmitted={() => void dismiss(true)}
          />
        </section>
      </UIProvider>
    </ThemeProvider>
  )
}

function FloatingWindow({ config }: { config: AppConfig }) {
  const isPanel = getCurrentWebviewWindow().label === 'float-panel'
  const [data, setData] = useState<TaskSnapshot | null>(null),
    [error, setError] = useState('')
  const start = useRef<{ x: number; y: number } | null>(null),
    dragged = useRef(false)
  const { text: t, chinese } = useText(config)
  const report = (err: unknown) => setError(errorText(err))
  useEffect(() => {
    const ctl = new AbortController()
    const subscribe = async () => {
      await Promise.all([
        observe<TaskSnapshot>('float:update', setData, ctl.signal),
        ...(isPanel
          ? [
              observe(
                'float-panel:open',
                () => {
                  setError('')
                  void invoke('float_panel_present', { width: 344, height: 332 }).catch(report)
                },
                ctl.signal,
              ),
              observe(
                'float-panel:close',
                () => {
                  void getCurrentWindow().hide().catch(report)
                },
                ctl.signal,
              ),
            ]
          : []),
      ])
      if (ctl.signal.aborted) return
      const drop = await getCurrentWebviewWindow().onDragDropEvent(({ payload }) => {
        if (payload.type !== 'drop') return
        const links = payload.paths.filter((path) => /\.torrent$/i.test(path))
        if (links.length) void invoke('add_window_open', { batch: { links } }).catch(report)
      })
      if (ctl.signal.aborted) {
        drop()
        return
      }
      ctl.signal.addEventListener('abort', drop, { once: true })
      await invoke('float_window_ready')
    }
    void subscribe().catch(report)
    return () => ctl.abort()
  }, [isPanel])
  const rate = bytes(data?.stat.downloadSpeed || 0, config.iecSizeUnits)
  return (
    <ThemeProvider theme="minimal" mode={config.theme === 'auto' ? 'system' : config.theme}>
      <UIProvider locale={chinese ? 'zh-CN' : 'en-US'}>
        {isPanel ? (
          <main className="transfer-panel">
            <header>
              <strong
                data-tauri-drag-region
                onMouseDown={(e) => {
                  if (e.button === 0) void invoke('float_panel_start_drag').catch(report)
                }}
              >
                {t('Transfers', '当前传输')}
              </strong>
              <IconButton
                label={t('Open download queue', '打开任务队列')}
                onClick={() => void invoke('float_window_open_main').catch(report)}
              >
                <ArrowUpRight size={16} />
              </IconButton>
              <IconButton label={t('Close', '关闭')} onClick={() => void invoke('float_panel_dismiss').catch(report)}>
                <X size={15} />
              </IconButton>
            </header>
            <small>
              ↓ {rate}/s　↑ {bytes(data?.stat.uploadSpeed || 0, config.iecSizeUnits)}/s
            </small>
            <ul>
              {data?.tasks.map((task) => (
                <li key={task.gid}>
                  <span title={taskName(task)}>
                    {taskName(task)}
                    <small>{Math.round(progress(task))}%</small>
                  </span>
                  <IconButton
                    size="small"
                    label={task.status === 'paused' ? t('Resume', '继续') : t('Pause', '暂停')}
                    onClick={() =>
                      void (task.status === 'paused' ? commands.resume(task.gid) : commands.pause(task.gid)).catch(
                        report,
                      )
                    }
                  >
                    {task.status === 'paused' ? <Play size={15} /> : <Pause size={15} />}
                  </IconButton>
                </li>
              ))}
            </ul>
            {data && !data.tasks.length && (
              <Placeholder variant="empty" title={t('No active transfers', '暂无进行中的传输')} />
            )}
            {error && <p role="alert">{error}</p>}
          </main>
        ) : (
          <button
            className="transfer-orb"
            type="button"
            aria-label={t('Open transfers', '打开传输面板')}
            title={error || rate + '/s'}
            onPointerDown={(e) => {
              start.current = { x: e.screenX, y: e.screenY }
              dragged.current = false
              e.currentTarget.setPointerCapture(e.pointerId)
            }}
            onPointerMove={(e) => {
              if (
                start.current &&
                e.buttons === 1 &&
                Math.hypot(e.screenX - start.current.x, e.screenY - start.current.y) > 4
              ) {
                start.current = null
                dragged.current = true
                void getCurrentWindow().startDragging().catch(report)
              }
            }}
            onPointerUp={() => {
              start.current = null
            }}
            onClick={() => {
              if (!dragged.current) void invoke('float_panel_toggle').catch(report)
              dragged.current = false
            }}
          >
            <ArrowDownToLine size={15} />
            <span>{rate}</span>
          </button>
        )}
      </UIProvider>
    </ThemeProvider>
  )
}

const host = document.getElementById('app')
if (!host) throw new Error('Desktop root element missing')
const root = createRoot(host)
const windowLabel = getCurrentWebviewWindow().label
void readConfig()
  .then((config) => {
    if (config.locale && config.locale !== 'auto') document.documentElement.lang = config.locale
    else document.documentElement.lang = navigator.language
    if (windowLabel === 'main') root.render(<Desktop config={config} />)
    else if (windowLabel === 'add') root.render(<AddWindow config={config} />)
    else root.render(<FloatingWindow config={config} />)
  })
  .catch((failure) => {
    root.render(
      <main className="desktop-fatal" role="alert">
        {errorText(failure)}
      </main>,
    )
    if (windowLabel === 'main')
      void getCurrentWindow()
        .show()
        .catch(() => undefined)
  })
