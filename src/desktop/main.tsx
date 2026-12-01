import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { IconButton, ShellHeader, ThemeProvider, UIProvider } from '@robert-stackflow/oneui'
import { X } from 'lucide-react'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow'
import { emit } from '@tauri-apps/api/event'
import type { AppConfig } from '@shared/types'
import { errorText, fromInputs, invoke, observe, readConfig, type AddInputs, type AddSource } from './native'
import { Desktop } from './Desktop'
import { DownloadForm, type CreatedDownload } from './DownloadForm'
import { DownloadProgress } from './DownloadProgress'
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

function DownloadTitleBar({
  title,
  closeLabel,
  onError,
}: {
  title: string
  closeLabel: string
  onError: (message: string) => void
}) {
  return (
    <div
      className="workspace-titlebar download-titlebar"
      onMouseDown={(event) => {
        if (event.button === 0 && event.target instanceof Element && !event.target.closest('button')) {
          void getCurrentWindow()
            .startDragging()
            .catch((e) => onError(errorText(e)))
        }
      }}
    >
      <ShellHeader
        title={title}
        windowControls={
          <IconButton
            size="small"
            label={closeLabel}
            onClick={() =>
              void getCurrentWindow()
                .close()
                .catch((e) => onError(errorText(e)))
            }
          >
            <X size={16} />
          </IconButton>
        }
      />
    </div>
  )
}

function ProgressWindow({ config }: { config: AppConfig }) {
  const { chinese, text } = useText(config)
  const [tasks, setTasks] = useState<CreatedDownload[]>([])
  const [error, setError] = useState('')
  const title = text('Download progress', '下载进度')
  useEffect(() => {
    const window = getCurrentWindow()
    async function open() {
      try {
        await window.setDecorations(config.systemTitleBar)
        await window.setTitle(title + ' · Faster')
        setTasks(await invoke<CreatedDownload[]>('progress_window_tasks'))
      } catch (failure) {
        setError(errorText(failure))
      }
      await window.show()
      await window.setFocus()
    }
    void open().catch((failure) => setError(errorText(failure)))
  }, [config.systemTitleBar, title])
  return (
    <ThemeProvider theme="minimal" mode={config.theme === 'auto' ? 'system' : config.theme}>
      <UIProvider locale={chinese ? 'zh-CN' : 'en-US'}>
        <section className="standalone-download">
          {!config.systemTitleBar && (
            <DownloadTitleBar title={title} closeLabel={text('Close', '关闭')} onError={setError} />
          )}
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          {!!tasks.length && (
            <DownloadProgress
              tasks={tasks}
              iec={config.iecSizeUnits}
              taskbarProgress={config.showProgressBar}
              text={text}
            />
          )}
        </section>
      </UIProvider>
    </ThemeProvider>
  )
}

function AddWindow({ config }: { config: AppConfig }) {
  const { chinese, text } = useText(config)
  const [sources, setSources] = useState<AddSource[]>([])
  const [error, setError] = useState('')
  const needsFocus = useRef(true)
  const title = text('New download', '新建下载')
  function focusForm() {
    requestAnimationFrame(() => {
      const target = document.querySelector<HTMLElement>('#download-links, .download-source-name')
      target?.focus({ preventScroll: true })
    })
  }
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
      const focus = needsFocus.current
      needsFocus.current = false
      void invoke('add_window_present', { animate: false })
        .then(() => {
          if (focus && !controller.signal.aborted) focusForm()
        })
        .catch(report)
    }
    async function start() {
      await getCurrentWindow().setDecorations(config.systemTitleBar)
      await observe<AddInputs>('add-window:inputs', receive, controller.signal)
      receive(await invoke<AddInputs>('add_window_attach'))
    }
    void start().catch(report)
    return () => controller.abort()
  }, [config.systemTitleBar])

  useEffect(() => {
    void getCurrentWindow()
      .setTitle(title + ' · Faster')
      .catch((e: unknown) => setError(errorText(e)))
  }, [title])

  const closing = useRef(false)
  async function dismiss(submitted: boolean, progressTasks: CreatedDownload[] = []) {
    if (closing.current) return
    closing.current = true
    try {
      let queued = await invoke<AddInputs>('add_window_detach')
      needsFocus.current = true
      setSources([])
      setError('')
      setFormId((value) => value + 1)
      if (submitted) void emit('add-window:submitted').catch(() => undefined)
      if (progressTasks.length) {
        await invoke('add_window_leave')
        try {
          await invoke('progress_window_open', { tasks: progressTasks })
        } catch (failure) {
          setError(errorText(failure))
          setSources(fromInputs(queued))
          await invoke('add_window_present', { animate: false })
          return
        }
      }
      if (!queued.manual && !fromInputs(queued).length) {
        if (!progressTasks.length) await invoke('add_window_leave')
        queued = await invoke<AddInputs>('add_window_park')
      }
      const incoming = fromInputs(queued)
      if (queued.manual || incoming.length) {
        setSources((previous) => [...previous, ...incoming])
        await invoke('add_window_present', { animate: false })
        needsFocus.current = false
        focusForm()
      }
    } catch (failure) {
      setError(errorText(failure))
    } finally {
      closing.current = false
    }
  }

  return (
    <ThemeProvider theme="minimal" mode={config.theme === 'auto' ? 'system' : config.theme}>
      <UIProvider locale={chinese ? 'zh-CN' : 'en-US'}>
        <section className="standalone-download">
          {!config.systemTitleBar && (
            <DownloadTitleBar title={title} closeLabel={text('Close', '关闭')} onError={setError} />
          )}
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
            onClose={() => void dismiss(false)}
            onSubmitted={(tasks, show) => void dismiss(true, show ? tasks : [])}
          />
        </section>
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
    else if (windowLabel.startsWith('download-progress-')) root.render(<ProgressWindow config={config} />)
  })
  .catch((failure) => {
    root.render(
      <main className="desktop-fatal" role="alert">
        {errorText(failure)}
      </main>,
    )
    if (windowLabel === 'main' || windowLabel.startsWith('download-progress-'))
      void getCurrentWindow()
        .show()
        .catch(() => undefined)
  })
