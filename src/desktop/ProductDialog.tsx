import { useEffect, useState } from 'react'
import { Button, Dialog, IconButton, MenuItem, useToast } from '@robert-stackflow/oneui'
import { ArrowUpRight, Boxes, Copy, Globe, History, SlidersHorizontal } from 'lucide-react'
import { writeText } from '@tauri-apps/plugin-clipboard-manager'
import { openUrl } from '@tauri-apps/plugin-opener'
import { PROXY_SCOPES } from '@shared/constants'
import type { AppConfig } from '@shared/types'
import { resolveAppProxyUrl } from '@shared/utils/proxy'
import { BrowserConnections } from './BrowserConnections'
import { UpdateDownloadDialog } from './UpdateDownloadDialog'
import { invoke, errorText, type EngineState } from './native'
import { downloadAppUpdate, type UpdateDownloadProgress } from './updateDownload'

type Props = {
  page: 'extension' | 'about'
  version: string
  engine: EngineState
  config: AppConfig
  text: (en: string, zh: string) => string
  onClose: () => void
  onSettings: (target: 'extension') => void
}
export function ProductDialog({ page, version, engine, config, text: t, onClose, onSettings }: Props) {
  const extension = page === 'extension'
  const [engineVersion, setEngineVersion] = useState('')
  const [updateVersion, setUpdateVersion] = useState('')
  const [updating, setUpdating] = useState(false)
  const [updateTransfer, setUpdateTransfer] = useState<UpdateDownloadProgress | 'installing'>()
  const toast = useToast()
  async function run(fn: () => Promise<unknown>, message?: string) {
    try {
      await fn()
      if (message) toast(message, { id: 'clipboard', tone: 'success' })
    } catch (e) {
      toast(errorText(e), 'error')
    }
  }
  useEffect(() => {
    let live = true
    if (!extension && engine.phase === 'running')
      void invoke<{ version: string }>('aria2_get_version')
        .then((v) => {
          if (live) setEngineVersion(v.version)
        })
        .catch((e) => {
          if (live) {
            setEngineVersion('—')
            toast(errorText(e), 'error')
          }
        })
    return () => {
      live = false
    }
  }, [extension, engine.phase, toast])
  const engineText = engine.phase === 'running' ? engineVersion || '…' : t('Offline', '离线')
  const endpoint = 'http://127.0.0.1:' + config.extensionApiPort
  const locale = config.locale === 'auto' ? navigator.language : config.locale
  async function update() {
    setUpdating(true)
    try {
      await run(async () => {
        if (updateVersion) {
          setUpdateTransfer({ downloaded: 0 })
          await downloadAppUpdate(updateVersion, setUpdateTransfer)
          setUpdateTransfer('installing')
          await invoke('apply_update')
        } else {
          const found = await invoke<{ version: string } | null>('check_for_update', {
            channel: config.updateChannel,
            proxy: resolveAppProxyUrl(config.proxy, PROXY_SCOPES.UPDATE_APP),
          })
          setUpdateVersion(found?.version ?? '')
          toast(
            found ? t('Update available', '可用更新') + ' · ' + found.version : t('Up to date', '已是最新版本'),
            found ? 'info' : 'success',
          )
        }
      })
    } finally {
      setUpdateTransfer(undefined)
      setUpdating(false)
    }
  }

  if (updateTransfer)
    return (
      <UpdateDownloadDialog
        version={updateVersion}
        transfer={updateTransfer}
        locale={locale}
        iec={config.iecSizeUnits}
      />
    )

  const links = [
    [t('Faster source', 'Faster 源码'), 'https://github.com/Robert-Stackflow/Faster', Globe],
    [t('Aria2 Next source', 'Aria2 Next 源码'), 'https://github.com/AnInsomniacy/aria2-next', Boxes],
    [t('Release notes', '发布记录'), 'https://github.com/Robert-Stackflow/Faster/releases', History],
  ] as const

  return (
    <Dialog
      open
      className="product-dialog app-dialog"
      title={extension ? t('Browser extension', '浏览器扩展') : t('About', '关于')}
      onClose={onClose}
      footer={
        <div className="product-footer-actions">
          {extension ? (
            <>
              <Button size="small" variant="secondary" onClick={() => onSettings('extension')}>
                <SlidersHorizontal size={15} />
                {t('Connection settings', '连接设置')}
              </Button>
              <Button
                size="small"
                variant="primary"
                onClick={() =>
                  void run(() => openUrl('https://github.com/Robert-Stackflow/Faster/tree/main/extension'))
                }
              >
                {t('Get extension', '获取扩展')}
                <ArrowUpRight size={15} />
              </Button>
            </>
          ) : (
            <>
              <Button
                size="small"
                variant="ghost"
                onClick={() =>
                  void run(
                    () => writeText('Faster ' + version + '\nAria2 Next ' + engineText),
                    t('Versions copied', '版本信息已复制'),
                  )
                }
              >
                <Copy size={15} />
                {t('Copy version information', '复制版本信息')}
              </Button>
              <Button size="small" variant="primary" loading={updating} onClick={() => void update()}>
                {updateVersion
                  ? t('Download and install', '下载并安装') + ' ' + updateVersion
                  : t('Check for updates', '检查更新')}
              </Button>
            </>
          )}
        </div>
      }
    >
      <div className="product-content">
        <div className="product-identity">
          <img width={42} height={42} src="/faster.png" alt="" />
          <div>
            <h3>{extension ? 'Faster Connector' : 'Faster'}</h3>
            {extension ? (
              <p>{t('Send browser downloads and media to Faster.', '将浏览器下载和媒体发送到 Faster。')}</p>
            ) : version ? (
              <p>
                <span className="screen-reader-only">{t('Application version', '应用版本')} </span>v{version}
              </p>
            ) : null}
          </div>
        </div>
        {extension && <BrowserConnections locale={locale} />}
        {extension ? (
          <dl className="product-connection">
            <div>
              <dt>{t('Configured local endpoint', '本机连接地址')}</dt>
              <dd>
                <span className="product-endpoint">{endpoint}</span>
                <IconButton
                  size="small"
                  label={t('Copy endpoint', '复制连接地址')}
                  onClick={() => void run(() => writeText(endpoint), t('Address copied', '地址已复制'))}
                >
                  <Copy size={15} />
                </IconButton>
              </dd>
            </div>
            {config.extensionApiSecret && (
              <div>
                <dt>{t('API secret', 'API 密钥')}</dt>
                <dd>
                  <span className="product-secret" aria-hidden="true">
                    ••••••••
                  </span>
                  <IconButton
                    size="small"
                    label={t('Copy secret', '复制密钥')}
                    onClick={() =>
                      void run(() => writeText(config.extensionApiSecret), t('Secret copied', '密钥已复制'))
                    }
                  >
                    <Copy size={15} />
                  </IconButton>
                </dd>
              </div>
            )}
          </dl>
        ) : (
          <>
            <dl className="product-versions">
              <div>
                <dt>Aria2 Next</dt>
                <dd>{engineText}</dd>
              </div>
              <div>
                <dt>{t('Interface', '界面组件')}</dt>
                <dd>OneUI</dd>
              </div>
            </dl>
            <div className="product-links">
              {links.map(([label, url, Icon]) => (
                <MenuItem
                  key={url}
                  label={label}
                  icon={<Icon size={16} />}
                  trailing={<ArrowUpRight size={15} />}
                  onClick={() => void run(() => openUrl(url))}
                />
              ))}
            </div>
          </>
        )}
      </div>
    </Dialog>
  )
}
