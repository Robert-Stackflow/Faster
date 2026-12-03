import { useCallback, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { IconButton, ShellHeader, ThemeProvider, ToastProvider, UIProvider } from '@robert-stackflow/oneui'
import { X } from 'lucide-react'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow'
import { emit } from '@tauri-apps/api/event'
import type { AppConfig } from '@shared/types'
import { errorText, fromInputs, invoke, observe, readConfig, type AddInputs, type AddSource } from './native'
import { Desktop } from './Desktop'
import { DownloadForm, type CreatedDownload } from './DownloadForm'
import { DownloadProgress } from './DownloadProgress'
import { appendDownloadLinks } from './downloadSources'
import '@robert-stackflow/oneui/styles/themes.css'
import '@robert-stackflow/oneui/styles/base.css'
import '@shared/task-ui/taskAppearance.css'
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
  const [ready, setReady] = useState(false)
  const [presented, setPresented] = useState(false)
  const header = useRef<HTMLDivElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const title = text('Download progress', '下载进度')
  useEffect(() => {
    let cancelled = false
    const window = getCurrentWindow()
    async function open() {
      try {
        await window.setDecorations(config.systemTitleBar)
        await window.setTitle(title + ' · Faster')
        const downloads = await invoke<CreatedDownload[]>('progress_window_tasks')
        if (!cancelled) setTasks(downloads)
      } catch (failure) {
        if (!cancelled) setError(errorText(failure))
      }
      if (!cancelled) setReady(true)
    }
    void open()
    return () => {
      cancelled = true
    }
  }, [config.systemTitleBar, title])
  useEffect(() => {
    const chrome = header.current
    const body = content.current
    if (!ready || !chrome) return
    const window = getCurrentWindow()
    let cancelled = false
    let pending = false
    let shown = false
    let frame = 0
    let previousHeight = -1

    async function fit() {
      if (pending || cancelled) return
      const height = Math.ceil(
        (chrome?.getBoundingClientRect().height ?? 0) + (body?.getBoundingClientRect().height ?? 0),
      )
      if (height === previousHeight) return
      previousHeight = height
      pending = true
      try {
        await invoke('progress_window_fit', { height })
      } catch (failure) {
        if (!cancelled) setError(errorText(failure))
      } finally {
        pending = false
      }
      if (cancelled) return
      if (!shown) {
        shown = true
        try {
          await window.show()
          if (!cancelled) {
            setPresented(true)
            await window.setFocus()
          }
        } catch (failure) {
          if (!cancelled) setError(errorText(failure))
        }
      }
      if (!cancelled) schedule()
    }

    function schedule() {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => void fit())
    }

    // Observe intrinsic content so fitting the viewport cannot feed back into itself.
    const observer = new ResizeObserver(schedule)
    observer.observe(chrome)
    if (body) observer.observe(body)
    void fit()
    return () => {
      cancelled = true
      cancelAnimationFrame(frame)
      observer.disconnect()
    }
  }, [ready, tasks])
  return (
    <ThemeProvider theme="minimal" mode={config.theme === 'auto' ? 'system' : config.theme}>
      <UIProvider locale={chinese ? 'zh-CN' : 'en-US'} toastPosition="top-center">
        <ToastProvider>
          <section className="standalone-download">
            <div ref={header} className="progress-window-header">
              {!config.systemTitleBar && (
                <DownloadTitleBar title={title} closeLabel={text('Close', '关闭')} onError={setError} />
              )}
              {error && (
                <p className="form-error" role="alert">
                  {error}
                </p>
              )}
            </div>
            {!!tasks.length && (
              <DownloadProgress
                tasks={tasks}
                contentRef={content}
                iec={config.iecSizeUnits}
                taskbarProgress={config.showProgressBar}
                autoClose={presented && config.closeProgressOnComplete}
                text={text}
              />
            )}
          </section>
        </ToastProvider>
      </UIProvider>
    </ThemeProvider>
  )
}

function AddWindow({ config }: { config: AppConfig }) {
  const { chinese, text } = useText(config)
  const [sources, setSources] = useState<AddSource[]>([])
  const [links, setLinks] = useState('')
  const [error, setError] = useState('')
  const needsFocus = useRef(true)
  const header = useRef<HTMLDivElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const footer = useRef<HTMLElement>(null)
  const [presentation, setPresentation] = useState(0)
  const title = text('New download', '新建下载')
  function focusForm() {
    requestAnimationFrame(() => {
      const form = document.querySelector<HTMLFormElement>('.download-form')
      const linkInput = form?.querySelector<HTMLTextAreaElement>('#download-links')
      const target = linkInput && !linkInput.value.trim() ? linkInput : form
      target?.focus({ preventScroll: true })
    })
  }
  const [formId, setFormId] = useState(0)
  function acceptInputs(batch: AddInputs): boolean {
    const incoming = fromInputs(batch)
    const clipboardText = batch.clipboardTexts?.join('\n')
    if (!incoming.length && !clipboardText && !batch.manual) return false
    if (incoming.length) setSources((previous) => [...previous, ...incoming])
    if (clipboardText) setLinks((previous) => appendDownloadLinks(previous, clipboardText))
    return true
  }

  const measureHeight = useCallback(() => {
    return Math.ceil(
      [header.current, content.current, footer.current].reduce(
        (height, element) => height + (element?.getBoundingClientRect().height ?? 0),
        0,
      ),
    )
  }, [])

  useEffect(() => {
    const elements = [header.current, content.current, footer.current]
    let frame = 0
    let previousHeight = -1
    let active = true
    let pending = false
    let reported = false

    function schedule() {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const height = measureHeight()
        if (!active || pending || height === previousHeight) return
        previousHeight = height
        pending = true
        void invoke('add_window_fit', { height })
          .catch((failure: unknown) => {
            if (active && !reported) console.warn('Could not fit the add window.', failure)
            reported = true
          })
          .finally(() => {
            pending = false
            if (active) schedule()
          })
      })
    }

    const observer = new ResizeObserver(schedule)
    for (const element of elements) if (element) observer.observe(element)
    schedule()
    return () => {
      active = false
      cancelAnimationFrame(frame)
      observer.disconnect()
    }
  }, [formId, measureHeight])

  useEffect(() => {
    if (!presentation) return
    let active = true
    async function present() {
      // Measure after the incoming sources have rendered, before the window is shown.
      await invoke('add_window_fit', { height: measureHeight() }).catch(() => undefined)
      if (!active) return
      await invoke('add_window_present', { animate: false })
      if (active && needsFocus.current) {
        needsFocus.current = false
        focusForm()
      }
    }
    void present().catch((failure: unknown) => {
      if (active) setError(errorText(failure))
    })
    return () => {
      active = false
    }
  }, [measureHeight, presentation])

  useEffect(() => {
    const controller = new AbortController()
    const report = (failure: unknown) => {
      if (!controller.signal.aborted) setError(errorText(failure))
    }
    function receive(batch: AddInputs) {
      if (!controller.signal.aborted && acceptInputs(batch)) setPresentation((value) => value + 1)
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
      setLinks('')
      setError('')
      setFormId((value) => value + 1)
      if (submitted) void emit('add-window:submitted').catch(() => undefined)
      if (progressTasks.length) {
        await invoke('add_window_leave')
        try {
          await invoke('progress_window_open', { tasks: progressTasks })
        } catch (failure) {
          setError(errorText(failure))
          acceptInputs(queued)
          setPresentation((value) => value + 1)
          return
        }
      }
      if (!queued.manual && !queued.clipboardTexts?.length && !fromInputs(queued).length) {
        if (!progressTasks.length) await invoke('add_window_leave')
        queued = await invoke<AddInputs>('add_window_park')
      }
      if (acceptInputs(queued)) setPresentation((value) => value + 1)
    } catch (failure) {
      setError(errorText(failure))
    } finally {
      closing.current = false
    }
  }

  return (
    <ThemeProvider theme="minimal" mode={config.theme === 'auto' ? 'system' : config.theme}>
      <UIProvider locale={chinese ? 'zh-CN' : 'en-US'} toastPosition="top-center">
        <ToastProvider>
          <section className="standalone-download">
            <div ref={header} className="add-window-header">
              {!config.systemTitleBar && (
                <DownloadTitleBar title={title} closeLabel={text('Close', '关闭')} onError={setError} />
              )}
              {error && (
                <p className="form-error" role="alert">
                  {error}
                </p>
              )}
            </div>
            <DownloadForm
              key={formId}
              config={config}
              text={text}
              initial={sources}
              links={links}
              setLinks={setLinks}
              contentRef={content}
              footerRef={footer}
              onClose={() => void dismiss(false)}
              onSubmitted={(tasks, show) => void dismiss(true, show ? tasks : [])}
            />
          </section>
        </ToastProvider>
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
