import { useEffect, useState } from 'react'
import { Dialog, IconButton, MenuItem, SettingRow, SettingsCard, Button } from '@robert-stackflow/oneui'
import { ArrowUpRight, Boxes, Copy, ExternalLink, Globe, PackageOpen, SlidersHorizontal } from 'lucide-react'
import { writeText } from '@tauri-apps/plugin-clipboard-manager'
import { openUrl } from '@tauri-apps/plugin-opener'
import type { AppConfig } from '@shared/types'
import { invoke, errorText, type EngineState } from './native'

const stores = [
  ['Chrome', 'Chrome Web Store', 'https://chromewebstore.google.com/detail/ofeajdebdjajhkmcmamagokecnbephhl'],
  [
    'Edge',
    'Microsoft Edge Add-ons',
    'https://microsoftedge.microsoft.com/addons/detail/loojjolhejmakcdlbidigoniobfanjlb',
  ],
  ['Firefox', 'Firefox Add-ons', 'https://addons.mozilla.org/firefox/addon/rayburst-connect/'],
]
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
  const [error, setError] = useState('')
  const [feedback, setFeedback] = useState('')
  async function run(fn: () => Promise<unknown>, message = '') {
    setError('')
    setFeedback('')
    try {
      await fn()
      setFeedback(message)
    } catch (e) {
      setError(errorText(e))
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
          if (live) setError(errorText(e))
        })
    return () => {
      live = false
    }
  }, [extension, engine.phase])
  const engineText = engine.phase === 'running' ? engineVersion || '…' : t('Offline', '离线')
  const endpoint = 'http://127.0.0.1:' + config.extensionApiPort
  return (
    <Dialog
      open
      className="product-dialog app-dialog"
      title={extension ? t('Browser extension', '浏览器扩展') : t('About', '关于')}
      onClose={onClose}
      footer={
        <div className="product-footer">
          <span role="status">{feedback}</span>
          {extension ? (
            <Button size="small" variant="secondary" onClick={() => onSettings('extension')}>
              <SlidersHorizontal size={15} />
              {t('Connection settings', '连接设置')}
            </Button>
          ) : (
            <Button
              size="small"
              variant="secondary"
              disabled={updating}
              onClick={async () => {
                setUpdating(true)
                setError('')
                try {
                  if (updateVersion) {
                    await invoke('download_update', { version: updateVersion })
                    await invoke('apply_update')
                  } else {
                    const found = await invoke<{ version: string } | null>('check_for_update', {
                      channel: config.updateChannel,
                      proxy: null,
                    })
                    setUpdateVersion(found?.version ?? '')
                    setFeedback(
                      found
                        ? t('Update available', '可用更新') + ' · ' + found.version
                        : t('Up to date', '已是最新版本'),
                    )
                  }
                } catch (e) {
                  setError(errorText(e))
                } finally {
                  setUpdating(false)
                }
              }}
            >
              {updateVersion
                ? t('Download and install', '下载并安装') + ' ' + updateVersion
                : t('Check for updates', '检查更新')}
            </Button>
          )}
        </div>
      }
    >
      <div className="product-content">
        <div className="product-identity">
          <img width={40} height={40} src="/faster.png" alt="" />
          <div>
            <h3>{extension ? 'Faster Connector' : 'Faster'}</h3>
            <p>
              {extension
                ? t('Send links and media to Faster.', '将浏览器中的链接和媒体发送到 Faster。')
                : t('Desktop download manager', '桌面下载管理器')}
            </p>
          </div>
        </div>
        {extension ? (
          <>
            <section>
              <h4>{t('Compatible upstream extensions', '兼容的上游扩展')}</h4>
              <div className="product-links">
                {stores.map(([name, store, url]) => (
                  <MenuItem
                    label={name}
                    meta={store}
                    key={name}
                    trailing={<ArrowUpRight size={15} />}
                    onClick={() => void run(() => openUrl(url))}
                  />
                ))}
                <MenuItem
                  label={t('Offline packages', '离线安装包')}
                  icon={<PackageOpen size={16} />}
                  trailing={<ArrowUpRight size={15} />}
                  onClick={() =>
                    void run(() => openUrl('https://github.com/AnInsomniacy/rayburst-connect/releases/latest'))
                  }
                />
              </div>
            </section>
            <SettingsCard>
              <SettingRow title={t('Configured local endpoint', '本机连接地址')}>
                <code>{endpoint}</code>
                <IconButton
                  size="small"
                  label={t('Copy endpoint', '复制连接地址')}
                  onClick={() => void run(() => writeText(endpoint), t('Address copied', '地址已复制'))}
                >
                  <Copy size={15} />
                </IconButton>
              </SettingRow>
              {config.extensionApiSecret && (
                <SettingRow title={t('API secret', 'API 密钥')} divider>
                  <Button
                    size="small"
                    variant="secondary"
                    onClick={() =>
                      void run(() => writeText(config.extensionApiSecret), t('Secret copied', '密钥已复制'))
                    }
                  >
                    <Copy size={14} />
                    {t('Copy secret', '复制密钥')}
                  </Button>
                </SettingRow>
              )}
            </SettingsCard>
          </>
        ) : (
          <>
            <SettingsCard>
              <SettingRow title={t('Application version', '应用版本')}>
                <span>{version || '—'}</span>
              </SettingRow>
              <SettingRow title="Aria2 Next" divider>
                <span>{engineText}</span>
              </SettingRow>
              <SettingRow title={t('Interface', '界面组件')} divider>
                OneUI
              </SettingRow>
            </SettingsCard>
            <section>
              <h4>{t('Project resources', '项目资源')}</h4>
              <div className="product-links">
                {(
                  [
                    [t('Rayburst source', 'Rayburst 源码'), 'https://github.com/AnInsomniacy/rayburst', Globe],
                    [t('Aria2 Next source', 'Aria2 Next 源码'), 'https://github.com/AnInsomniacy/aria2-next', Boxes],
                    [
                      t('Upstream release notes', '上游版本记录'),
                      'https://github.com/AnInsomniacy/rayburst/releases',
                      ExternalLink,
                    ],
                  ] as const
                ).map(([label, url, Icon]) => {
                  return (
                    <MenuItem
                      key={url}
                      label={label}
                      icon={<Icon size={16} />}
                      trailing={<ArrowUpRight size={15} />}
                      onClick={() => void run(() => openUrl(url))}
                    />
                  )
                })}
              </div>
            </section>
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
          </>
        )}
        {error && (
          <p role="alert" className="form-error">
            {error}
          </p>
        )}
      </div>
    </Dialog>
  )
}
