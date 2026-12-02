import { useEffect, useState } from 'react'
import { Badge } from '@robert-stackflow/oneui'
import english from '@shared/locales/en-US/messages.json'
import chinese from '@shared/locales/zh-CN/messages.json'
import { loadDesktopMessages, lookup } from './localization'
import { invoke } from './native'

const browsers = [
  { id: 'chrome', name: 'Google Chrome', alwaysShow: true },
  { id: 'edge', name: 'Microsoft Edge', alwaysShow: true },
  { id: 'firefox', name: 'Firefox', alwaysShow: true },
  { id: 'brave', name: 'Brave', alwaysShow: false },
  { id: 'opera', name: 'Opera', alwaysShow: false },
  { id: 'vivaldi', name: 'Vivaldi', alwaysShow: false },
  { id: 'chromium', name: 'Chromium', alwaysShow: false },
]

type ConnectorStatus = { browser: string; connected: boolean }
const STATUS_REFRESH_MS = 5_000

export function BrowserConnections({ locale }: { locale: string }) {
  const [status, setStatus] = useState<ConnectorStatus[] | null>()
  const [localized, setLocalized] = useState<{ locale: string; messages: unknown }>()

  useEffect(() => {
    let active = true
    void loadDesktopMessages(locale)
      ?.then((messages) => {
        if (active) setLocalized({ locale, messages })
      })
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [locale])

  useEffect(() => {
    let active = true
    let timer: ReturnType<typeof setTimeout>
    async function readStatus() {
      const next = await invoke<ConnectorStatus[]>('connector_status').catch(() => null)
      if (!active) return
      setStatus(next)
      timer = setTimeout(readStatus, STATUS_REFRESH_MS)
    }
    void readStatus()
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [])

  const fallback = locale.toLowerCase().startsWith('zh') ? chinese.about : english.about
  const label = (key: keyof typeof english.about) =>
    (localized?.locale === locale && lookup(localized.messages, 'about.' + key)) || fallback[key]
  const observed = new Map(status?.map(({ browser, connected }) => [browser, connected]))
  return (
    <section className="product-browser-connections" aria-labelledby="browser-connections-title">
      <h4 id="browser-connections-title">{label('browser-connections')}</h4>
      <dl className="product-connection" aria-busy={status === undefined}>
        {browsers
          .filter(({ id, alwaysShow }) => alwaysShow || observed.has(id))
          .map(({ id, name }) => {
            const connected = observed.get(id) ?? false
            return (
              <div key={id}>
                <dt>{name}</dt>
                <dd>
                  <Badge tone={connected ? 'success' : 'neutral'}>
                    {status === undefined
                      ? label('loading')
                      : status === null
                        ? label('unavailable')
                        : label(connected ? 'browser-connected' : 'browser-disconnected')}
                  </Badge>
                </dd>
              </div>
            )
          })}
      </dl>
    </section>
  )
}
