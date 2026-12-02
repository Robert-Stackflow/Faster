import { useEffect, useState } from 'react'
import { Badge } from '@robert-stackflow/oneui'
import { useDesktopLabels } from './localization'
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
  const label = useDesktopLabels(locale)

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

  const observed = new Map(status?.map(({ browser, connected }) => [browser, connected]))
  return (
    <section className="product-browser-connections" aria-labelledby="browser-connections-title">
      <h4 id="browser-connections-title">{label('about.browser-connections')}</h4>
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
                      ? label('about.loading')
                      : status === null
                        ? label('about.unavailable')
                        : label(connected ? 'about.browser-connected' : 'about.browser-disconnected')}
                  </Badge>
                </dd>
              </div>
            )
          })}
      </dl>
    </section>
  )
}
