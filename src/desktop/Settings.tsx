import { platform } from '@tauri-apps/plugin-os'
import { isEqual } from 'lodash-es'
import { useEffect, useRef, useState } from 'react'
import {
  Button,
  Checkbox,
  DatePicker,
  NumberInput,
  Dialog,
  Input,
  SearchField,
  Placeholder,
  Combobox,
  Section,
  Select,
  SettingRow,
  SettingsCard,
  SettingsLayout,
  Switch,
  Textarea,
  useToast,
} from '@robert-stackflow/oneui'
import {
  FolderOpen,
  Plus,
  Save,
  Trash2,
  Settings2,
  ArrowDownToLine,
  Network,
  Share2,
  Radio,
  SlidersHorizontal,
} from 'lucide-react'
import { open, save as selectSavePath } from '@tauri-apps/plugin-dialog'
import { getVersion } from '@tauri-apps/api/app'
import { writeText } from '@tauri-apps/plugin-clipboard-manager'
import { buildSettingsBackup, parseSettingsBackup } from '@shared/utils/settingsBackup'
import { buildSystemConfigFromAppConfig } from '@shared/utils/systemConfig'
import { needRestartKeys } from '@shared/configKeys'
import { Ed2kSearch } from './Ed2kSearch'
import { PROXY_SCOPES, PROXY_SCOPE_OPTIONS } from '@shared/constants'
import { LOCALE_CATALOG } from '@shared/localeCatalog'
import {
  NUMERIC_CONFIG_CONSTRAINTS,
  NUMERIC_CONFIG_ENUM_VALUES,
  type NumericConfigKey,
  validateAppConfigCandidate,
} from '@shared/configConstraints'
import englishMessages from '@shared/locales/en-US/messages.json'
import chineseMessages from '@shared/locales/zh-CN/messages.json'
import type { AppConfig, SystemProxyInfo } from '@shared/types'
import { loadDesktopMessages, lookup } from './localization'
import { errorText, invoke, saveConfig } from './native'
import { settingsPageOrder, settingsPages, type SettingsPage } from './settingsFields'
import { taskRemovalBehavior, taskRemovalBehaviors, withTaskRemovalBehavior } from './taskRemoval'
import { DOWNLOAD_BEHAVIORS } from '@shared/downloadBehavior'

type Translate = (english: string, chinese: string) => string
type Group = SettingsPage
type Props = {
  target?: 'extension' | null
  open: boolean
  onClose: () => void
  config: AppConfig
  text: Translate
  onSave: (config: AppConfig) => void
}
type FieldValue = unknown
type Item = Record<string, unknown>
type Choice = { value: string; label: string }
type ListColumn = {
  key: string
  label: [string, string]
  initial: string | number | boolean | string[]
  values?: string[]
}

const groupIcons = {
  general: <Settings2 />,
  downloads: <ArrowDownToLine />,
  network: <Network />,
  bt: <Share2 />,
  ed2k: <Radio />,
  advanced: <SlidersHorizontal />,
}
const choices: Record<string, readonly string[]> = {
  theme: ['auto', 'light', 'dark'],
  taskCardMode: ['full', 'compact'],
  closeBehavior: ['ask', 'tray', 'quit'],
  notificationClickAction: ['reveal', 'open'],
  sharingMode: ['limits', 'always'],
  mediaDefaultFormat: ['mp4', 'mkv'],
  fileAllocation: ['none', 'trunc', 'prealloc', 'falloc'],
  taskRemovalBehavior: [...taskRemovalBehaviors],
  'proxy.mode': ['direct', 'system', 'manual'],
  btTransport: ['both', 'tcp', 'utp'],
  btEncryption: ['preferred', 'required', 'disabled'],
  btBlocklistScope: ['peers', 'peers-and-trackers', 'all'],
  magnetFileSelectionPolicy: ['prompt', 'manual', 'download-all'],
  extensionDownloadBehavior: DOWNLOAD_BEHAVIORS,
  'clipboard.downloadBehavior': DOWNLOAD_BEHAVIORS,
  extensionTorrentAction: ['open', 'save'],
  logLevel: ['trace', 'debug', 'info', 'warn', 'error', 'off'],
  aria2LogLevel: ['debug', 'info', 'notice', 'warn', 'error'],
}
const choiceMessagePrefixes: Partial<Record<string, string>> = {
  extensionDownloadBehavior: 'preferences.extension-behavior-',
  'clipboard.downloadBehavior': 'preferences.extension-behavior-',
  extensionTorrentAction: 'preferences.extension-torrent-',
  taskRemovalBehavior: 'preferences.task-removal-',
}
const optionLabels: Record<string, string> = {
  auto: '跟随系统',
  light: '浅色',
  dark: '深色',
  full: '详细',
  compact: '紧凑',
  ask: '询问',
  tray: '最小化到托盘',
  quit: '退出',
  stable: '稳定版',
  beta: '测试版',
  reveal: '显示所在文件夹',
  open: '打开文件',
  off: '关闭',
  downloading: '下载时',
  always: '始终',
  direct: '直连',
  system: '系统代理',
  manual: '手动代理',
  preferred: '优先',
  required: '强制',
  limits: '按时长和分享率限制',
  disabled: '禁用',
  confirm: '确认后下载',
  background: '后台下载',
  show: '下载并显示主窗口',
  save: '保存文件',
  trash: '移到回收站',
  permanent: '永久删除',
  both: 'TCP 和 uTP',
  peers: '仅节点',
  all: '全部',
  'download-all': '下载全部文件',
}

const preferredLabels: Record<string, [string, string]> = {
  'clipboard.types': ['Clipboard link types', '剪贴板链接类型'],
  newTaskStartPaused: ['Create downloads paused', '新任务默认暂停'],
  speedLimitEnabled: ['Enable speed limits', '启用限速'],
  maxOverallDownloadLimit: ['Global download speed limit', '全局下载限速'],
  maxOverallUploadLimit: ['Global upload speed limit', '全局上传限速'],
  maxDownloadLimit: ['Per-task download speed limit', '单任务下载限速'],
  maxUploadLimit: ['Per-task upload speed limit', '单任务上传限速'],
  speedScheduleEnabled: ['Schedule speed limits', '按时段限速'],
  fileCategories: ['File categories', '文件分类规则'],
  'proxy.server': ['Proxy address', '代理地址'],
  'proxy.scope': ['Proxy scope', '代理范围'],
  enableUpnp: ['Enable UPnP', '启用 UPnP'],
  userAgentProfiles: ['User-Agent profiles', 'User-Agent 配置'],
  userAgentRules: ['User-Agent rules', 'User-Agent 站点规则'],
  btTrackerSources: ['Tracker sources', 'Tracker 来源'],
}
const clipboardTypes = ['http', 'sftp', 'magnet', 'ed2k', 'thunder', 'btHash'] as const
const collectionColumns: Record<string, ListColumn[]> = {
  siteRules: [
    { key: 'enabled', label: ['Enabled', '启用'], initial: true },
    { key: 'hostPattern', label: ['Host pattern', '站点匹配规则'], initial: '' },
    { key: 'maxConnectionPerServer', label: ['Connections', '最大连接数'], initial: 0 },
    { key: 'proxy', label: ['Proxy', '代理'], initial: 'default', values: ['default', 'direct', 'proxy'] },
  ],
  fileCategories: [
    { key: 'label', label: ['Name', '名称'], initial: '' },
    { key: 'extensions', label: ['Extensions', '扩展名'], initial: [] },
    { key: 'filenamePatterns', label: ['Filename patterns', '文件名匹配规则'], initial: [] },
    { key: 'mimeTypes', label: ['MIME types', 'MIME 类型'], initial: [] },
    { key: 'urlPatterns', label: ['URL patterns', '地址匹配规则'], initial: [] },
    { key: 'urlPatternMode', label: ['Pattern type', '匹配类型'], initial: 'wildcard', values: ['wildcard', 'regex'] },
    { key: 'directory', label: ['Folder', '保存目录'], initial: '' },
    { key: 'directoryMode', label: ['Folder type', '目录类型'], initial: 'relative', values: ['relative', 'absolute'] },
  ],
  userAgentProfiles: [
    { key: 'name', label: ['Name', '名称'], initial: '' },
    { key: 'value', label: ['User-Agent', 'User-Agent'], initial: '' },
  ],
  userAgentRules: [
    { key: 'enabled', label: ['Enabled', '启用'], initial: true },
    { key: 'hostPattern', label: ['Host pattern', '站点匹配规则'], initial: '' },
    { key: 'profileId', label: ['Profile', '配置'], initial: '' },
    { key: 'overridePlugin', label: ['Override browser request', '覆盖浏览器请求'], initial: false },
  ],
}

function getField(config: AppConfig, key: string): FieldValue {
  const [head, tail] = key.split('.')
  if (key === 'taskRemovalBehavior') return taskRemovalBehavior(config)
  if (key === 'sharingMode') return config.keepSharing ? 'always' : 'limits'
  if (key === 'closeBehavior') return config.quitOnClose ? 'quit' : config.minimizeToTrayOnClose ? 'tray' : 'ask'
  return tail ? (config[head] as Item | undefined)?.[tail] : config[head]
}

function updateField(config: AppConfig, key: string, value: FieldValue): AppConfig {
  if (key === 'sharingMode') return { ...config, keepSharing: value === 'always' }
  if (key === 'closeBehavior')
    return { ...config, quitOnClose: value === 'quit', minimizeToTrayOnClose: value === 'tray' }
  const [head, tail] = key.split('.')
  return { ...config, [head]: tail ? { ...(config[head] as Item), [tail]: value } : value }
}

function CollectionEditor({
  field,
  title,
  items,
  config,
  text: t,
  onChange,
}: {
  field: string
  title: string
  items: unknown[]
  config: AppConfig
  text: Translate
  onChange: (value: unknown[]) => void
}) {
  const [openEditor, setOpenEditor] = useState(false)
  const [draft, setDraft] = useState<unknown[]>([])
  const columns = collectionColumns[field]
  function add() {
    const timestamp = Date.now()
    const item = {
      id: crypto.randomUUID(),
      createdAt: timestamp,
      updatedAt: timestamp,
      ...Object.fromEntries(columns.map(({ key, initial }) => [key, initial])),
    }
    setDraft((previous) => [...previous, item])
  }
  function edit(index: number, key: string, value: unknown) {
    setDraft((previous) =>
      previous.map((item, current) => (current === index ? { ...(item as Item), [key]: value } : item)),
    )
  }
  return (
    <>
      <Button
        variant="secondary"
        onClick={() => {
          setDraft(items)
          setOpenEditor(true)
        }}
      >
        {t('Edit', '编辑')} ({items.length})
      </Button>
      {openEditor && (
        <Dialog
          open
          title={title}
          onClose={() => setOpenEditor(false)}
          size="large"
          footer={
            <div className="button-row">
              <Button variant="secondary" onClick={() => setOpenEditor(false)}>
                {t('Cancel', '取消')}
              </Button>
              <Button
                variant="primary"
                onClick={() => {
                  onChange(draft)
                  setOpenEditor(false)
                }}
              >
                {t('Apply', '应用')}
              </Button>
            </div>
          }
        >
          <div className="settings-collection">
            {draft.map((entry, index) => {
              const item = entry as Item
              return (
                <div className="settings-collection-item" key={String(item.id ?? item.label ?? index)}>
                  {columns.map((column) => {
                    const label = t(...column.label)
                    const current = item[column.key] ?? column.initial
                    if (typeof column.initial === 'boolean')
                      return (
                        <Checkbox
                          key={column.key}
                          label={label}
                          checked={Boolean(current)}
                          onChange={(value) => edit(index, column.key, value)}
                        />
                      )
                    if (column.key === 'profileId')
                      return (
                        <Select
                          key={column.key}
                          label={label}
                          value={String(current)}
                          options={config.userAgentProfiles.map((profile) => ({
                            value: profile.id,
                            label: profile.name,
                          }))}
                          onChange={(value) => edit(index, column.key, value)}
                        />
                      )
                    if (column.values)
                      return (
                        <Select
                          key={column.key}
                          label={label}
                          value={String(current)}
                          options={column.values.map((value) => ({ value, label: value }))}
                          onChange={(value) => edit(index, column.key, value)}
                        />
                      )
                    if (typeof column.initial === 'number')
                      return (
                        <NumberInput
                          key={column.key}
                          label={label}
                          value={Number(current)}
                          min={0}
                          onChange={(value) => edit(index, column.key, value)}
                        />
                      )
                    return (
                      <Input
                        key={column.key}
                        label={label}
                        value={Array.isArray(current) ? current.join(', ') : String(current)}
                        onChange={(event) =>
                          edit(
                            index,
                            column.key,
                            Array.isArray(column.initial)
                              ? event.target.value
                                  .split(',')
                                  .map((part) => part.trim())
                                  .filter(Boolean)
                              : event.target.value,
                          )
                        }
                      />
                    )
                  })}
                  {!item.builtIn && (
                    <Button
                      variant="ghost"
                      onClick={() => setDraft((previous) => previous.filter((_, current) => current !== index))}
                    >
                      <Trash2 size={14} />
                      {t('Remove', '移除')}
                    </Button>
                  )}
                </div>
              )
            })}
            <Button variant="secondary" onClick={add}>
              <Plus size={15} />
              {t('Add', '添加')}
            </Button>
          </div>
        </Dialog>
      )}
    </>
  )
}

type NotificationAccess =
  | 'allowed'
  | 'blocked-for-app'
  | 'blocked-for-user'
  | 'blocked-by-policy'
  | 'unavailable'
  | 'unknown'

function NotificationSettings({
  messages,
  enabled,
  run,
  busy,
}: {
  messages: unknown
  enabled: boolean
  run: (label: string, action: () => Promise<unknown>) => Promise<void>
  busy: boolean
}) {
  const [access, setAccess] = useState<NotificationAccess>('unknown')
  useEffect(() => {
    let revision = 0
    function refresh() {
      const current = ++revision
      void invoke<NotificationAccess>('notification_access_state')
        .catch((): NotificationAccess => 'unknown')
        .then((result) => {
          if (current === revision) setAccess(result)
        })
    }
    refresh()
    window.addEventListener('focus', refresh)
    return () => {
      revision++
      window.removeEventListener('focus', refresh)
    }
  }, [])
  const blocked = access.startsWith('blocked-')
  function message(key: string) {
    return lookup(messages, key) || lookup(englishMessages, key) || ''
  }
  const status =
    access === 'unavailable'
      ? 'preferences.notification-unavailable'
      : blocked
        ? 'preferences.notification-blocked'
        : access === 'allowed'
          ? 'preferences.site-rule-enabled'
          : 'task.task-bt-metadata-unknown'
  const test = message('preferences.notification-test')
  const settings = message('preferences.notification-open-settings')
  return (
    <SettingRow title={message('preferences.system-notifications')} description={message(status)}>
      <div className="button-row">
        {(blocked || (access === 'unknown' && platform() === 'macos')) && (
          <Button
            variant="secondary"
            disabled={busy}
            onClick={() => void run(settings, () => invoke('open_notification_settings'))}
          >
            {settings}
          </Button>
        )}
        <Button
          variant="secondary"
          disabled={busy || !enabled || blocked || access === 'unavailable'}
          onClick={() =>
            void run(test, () =>
              invoke('send_app_system_notification', {
                title: 'Faster',
                body: message('preferences.notification-test-body'),
              }),
            )
          }
        >
          {test}
        </Button>
      </div>
    </SettingRow>
  )
}

export function Settings({ config, text: t, onSave, open: visible, target, onClose }: Props) {
  const [tab, setTab] = useState<Group>('general')
  const [search, setSearch] = useState('')
  const [draft, setDraft] = useState(config)
  const [retryApply, setRetryApply] = useState(false)
  const dirty = retryApply || !isEqual(draft, config)
  const [invalidKey, setInvalidKey] = useState('')
  const scrollArea = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (visible && target) {
      setTab(target === 'extension' ? 'advanced' : 'general')
      setSearch(t('Browser extension', '浏览器扩展'))
    }
    if (!visible) setRevealSecrets(false)
  }, [target, visible])
  useEffect(() => {
    scrollArea.current?.scrollTo({ top: 0 })
  }, [tab, search, visible])
  const previousConfig = useRef(config)
  useEffect(() => {
    const previous = previousConfig.current
    previousConfig.current = config
    if (previous === config) return
    setDraft((current) => {
      const changes = Object.entries(current).filter(
        ([key, value]) => value !== previous[key as keyof AppConfig] && value !== config[key as keyof AppConfig],
      )
      return changes.length ? { ...config, ...Object.fromEntries(changes) } : config
    })
  }, [config])
  const [saving, setSaving] = useState(false)
  const [revealSecrets, setRevealSecrets] = useState(false)
  const [error, setError] = useState('')
  const toast = useToast()
  const [activity, setActivity] = useState('')
  const [actionConfirmation, setActionConfirmation] = useState<{
    title: string
    action: () => Promise<unknown>
  } | null>(null)
  const [messages, setMessages] = useState<unknown>(t('en', 'zh') === 'zh' ? chineseMessages : englishMessages)
  const locale = config.locale === 'auto' ? navigator.language : config.locale
  useEffect(() => {
    let current = true
    void loadDesktopMessages(locale)?.then((value) => {
      if (current) setMessages(value)
    })
    return () => {
      current = false
    }
  }, [locale])

  const labels: Record<Group, string> = {
    general: t('General', '通用'),
    downloads: t('Downloads', '下载'),
    network: t('Network', '网络'),
    bt: 'BitTorrent',
    ed2k: 'eD2k',
    advanced: t('Advanced', '高级'),
  }
  function label(key: string, legacy: string) {
    const custom = preferredLabels[key]
    return custom ? t(...custom) : settingText(legacy) || key.replace(/([a-z])([A-Z])/g, '$1 $2')
  }
  function settingText(key?: string) {
    if (!key) return undefined
    return lookup(messages, key) || lookup(englishMessages, key)
  }
  function options(key: string): Choice[] | null {
    if (key === 'locale')
      return [
        { value: 'auto', label: t('System', '跟随系统') },
        ...LOCALE_CATALOG.map(({ code, label }) => ({ value: code, label })),
      ]
    const allowed = NUMERIC_CONFIG_ENUM_VALUES[key as keyof typeof NUMERIC_CONFIG_ENUM_VALUES]
    if (allowed)
      return allowed.map((value) => ({
        value: String(value),
        label:
          key === 'uiScale'
            ? Math.round(value * 100) + '%'
            : key === 'speedScheduleDays'
              ? value === 0
                ? t('Every day', '每天')
                : value === 31
                  ? t('Weekdays', '工作日')
                  : t('Weekends', '周末')
              : value === 0
                ? t('Off', '关闭')
                : value + ' ' + t('hours', '小时'),
      }))
    return (
      choices[key]?.map((value) => ({
        value,
        label:
          (choiceMessagePrefixes[key] && settingText(choiceMessagePrefixes[key] + value)) ||
          t(value, optionLabels[value] ?? value),
      })) ?? null
    )
  }
  function change(key: string, value: FieldValue) {
    setInvalidKey('')
    setError('')
    setDraft((previous) =>
      key === 'taskRemovalBehavior'
        ? withTaskRemovalBehavior(previous, value, config)
        : updateField(previous, key, value),
    )
  }
  async function run(labelText: string, action: () => Promise<unknown>, commandFeedback = true) {
    if (activity) return
    setActivity(labelText)
    setError('')
    try {
      await action()
      if (commandFeedback) toast(labelText + t(' completed.', '已完成。'), 'success')
    } catch (failure) {
      toast(errorText(failure), 'error')
    } finally {
      setActivity('')
    }
  }

  async function detectProxy() {
    const proxy = await invoke<SystemProxyInfo | null>('get_system_proxy')
    if (!proxy) {
      toast(t('No system proxy detected.', '没有检测到系统代理。'), 'info')
      return
    }
    if (proxy.isSocks) {
      toast(t('The system proxy uses SOCKS.', '系统代理使用 SOCKS。'), 'info')
      return
    }
    setDraft((previous) => ({
      ...previous,
      proxy: { ...previous.proxy, server: proxy.server, bypass: proxy.bypass, mode: 'manual' },
    }))
    setTab('network')
    setSearch('')
    toast(t('System proxy copied to the form.', '已把系统代理填入表单。'), 'success')
  }

  async function exportBackup() {
    const path = await selectSavePath({
      defaultPath: 'faster-settings.json',
      filters: [{ name: 'JSON', extensions: ['json'] }],
    })
    if (!path) return
    const content = JSON.stringify(buildSettingsBackup(config, await getVersion()), null, 2)
    await invoke('write_settings_backup_file', { path, content })
    toast(t('Backup saved.', '设置备份已保存。'), 'success')
  }

  async function importBackup() {
    const path = await open({ multiple: false, filters: [{ name: 'JSON', extensions: ['json'] }] })
    if (typeof path !== 'string') return
    setDraft(parseSettingsBackup(await invoke<string>('read_settings_backup_file', { path })))
    toast(t('Review the imported preferences, then save.', '请检查导入的设置，然后保存。'), 'info')
  }

  async function save() {
    const issues = validateAppConfigCandidate(draft)
    if (!draft.dir.trim() || issues.length) {
      const path = !draft.dir.trim() ? 'dir' : issues[0].path
      const group = settingsPageOrder.find((page) =>
        settingsPages[page].some((section) => section.fields.some(([key]) => key === path)),
      )
      setTab(group ?? tab)
      setSearch('')
      setInvalidKey(path)
      requestAnimationFrame(() => {
        const row = scrollArea.current?.querySelector<HTMLElement>('[data-setting-key="' + path + '"]')
        row?.scrollIntoView({ block: 'center' })
        row?.querySelector<HTMLElement>('input,button,textarea')?.focus({ preventScroll: true })
      })
      const issue = issues.find((issue) => issue.path === path)
      setError(
        issue
          ? t('Allowed range', '允许范围') + ' ' + issue.constraint.min + ' – ' + issue.constraint.max
          : t('Choose a download folder.', '请选择下载目录。'),
      )
      return
    }
    let persisted = retryApply
    setSaving(true)
    setError('')
    try {
      await saveConfig(draft, () => {
        persisted = true
        setRetryApply(true)
      })
      if (retryApply || draft.logLevel !== config.logLevel) await invoke('set_app_log_level', { level: draft.logLevel })
      if (
        retryApply ||
        draft.extensionApiPort !== config.extensionApiPort ||
        draft.allowRemoteAccess !== config.allowRemoteAccess
      )
        await invoke('restart_http_api', { port: draft.extensionApiPort })
      if (retryApply || draft.openAtLogin !== config.openAtLogin)
        await invoke('set_autostart', { enabled: draft.openAtLogin })
      if (restartEngine) await invoke('engine_restart', { cause: 'settingsChange' })
      setRetryApply(false)
      setInvalidKey('')
      onSave(draft)
      onClose()
      toast(t('Settings saved', '设置已保存'), 'success')
    } catch (failure) {
      const prefix = persisted
        ? t('Preferences saved. Retry applying changes.', '设置已写入，请重试应用更改。') + ' '
        : ''
      toast(prefix + errorText(failure), 'error')
    } finally {
      setSaving(false)
    }
  }

  function fieldControl(key: string, title: string) {
    const current = getField(draft, key)
    const available = options(key)
    if (
      available &&
      (key === 'extensionDownloadBehavior' || key === 'clipboard.downloadBehavior' || key === 'taskRemovalBehavior')
    )
      return (
        <Select label={title} value={String(current)} options={available} onChange={(value) => change(key, value)} />
      )
    if (available)
      return (
        <Combobox
          mode="input"
          allowCustomValue={false}
          label={title}
          value={String(current ?? '')}
          options={available}
          onChange={(value) => change(key, typeof current === 'number' ? Number(value) : value)}
        />
      )
    if (key === 'clipboard.types')
      return (
        <div className="settings-checks">
          {clipboardTypes.map((kind) => (
            <Checkbox
              key={kind}
              label={lookup(messages, 'preferences.clipboard-' + (kind === 'btHash' ? 'bt-hash' : kind)) || kind}
              checked={draft.clipboard[kind]}
              onChange={(value) => change('clipboard.' + kind, value)}
            />
          ))}
        </div>
      )
    if (key === 'proxy.scope')
      return (
        <div className="settings-checks">
          {PROXY_SCOPE_OPTIONS.filter(
            (entry) => draft.proxy.mode !== 'system' || entry !== PROXY_SCOPES.BITTORRENT,
          ).map((entry) => (
            <Checkbox
              key={entry}
              label={lookup(messages, 'preferences.proxy-scope-' + entry) || entry}
              checked={draft.proxy.scope?.includes(entry) ?? false}
              onChange={(next) =>
                change(
                  key,
                  next
                    ? [...(draft.proxy.scope ?? []), entry]
                    : (draft.proxy.scope ?? []).filter((item) => item !== entry),
                )
              }
            />
          ))}
        </div>
      )
    if (collectionColumns[key])
      return (
        <CollectionEditor
          field={key}
          title={title}
          items={Array.isArray(current) ? current : []}
          config={draft}
          text={t}
          onChange={(value) => change(key, value)}
        />
      )
    if (key === 'btTrackerSources') {
      const sources = draft.trackerSource
      return (
        <Textarea
          aria-label={title}
          rows={3}
          value={sources.join('\n')}
          onChange={(event) => change('trackerSource', event.target.value.split('\n'))}
        />
      )
    }
    if (typeof current === 'boolean')
      return <Switch label={title} checked={current} onChange={(value) => change(key, value)} />
    if (['maxOverallDownloadLimit', 'maxOverallUploadLimit', 'maxDownloadLimit', 'maxUploadLimit'].includes(key)) {
      const raw = String(current ?? '')
      const match = /^(\d*)([KM]?)$/i.exec(raw)
      if (match) {
        const suffix = match[2].toUpperCase()
        return (
          <div className="bandwidth-input">
            <NumberInput
              nullable
              label={title}
              min={0}
              value={match[1] ? Number(match[1]) : null}
              onChange={(n) => change(key, n === null ? '' : String(n) + suffix)}
            />
            <Select
              label={t('Unit', '单位')}
              value={suffix || 'B'}
              options={[
                { value: 'B', label: 'B/s' },
                { value: 'K', label: 'KiB/s' },
                { value: 'M', label: 'MiB/s' },
              ]}
              onChange={(unit) => change(key, (match[1] || '0') + (unit === 'B' ? '' : unit))}
            />
          </div>
        )
      }
    }
    if (typeof current === 'number') {
      const bounds = NUMERIC_CONFIG_CONSTRAINTS[key as NumericConfigKey]
      return (
        <NumberInput
          label={title}
          value={current}
          min={bounds?.min}
          max={bounds?.max}
          step={key === 'shareRatio' ? 0.1 : 1}
          onChange={(value) => change(key, value)}
        />
      )
    }
    if (key === 'speedScheduleFrom' || key === 'speedScheduleTo')
      return (
        <DatePicker
          label={title}
          mode="time"
          seconds={false}
          clearable={false}
          value={String(current)}
          onChange={(value) => change(key, value)}
        />
      )
    if (key === 'dir')
      return (
        <div className="directory-field">
          <Input aria-label={title} value={draft.dir} onChange={(event) => change(key, event.target.value)} />
          <Button
            variant="secondary"
            aria-label={t('Browse', '浏览')}
            onClick={() =>
              void open({ directory: true, defaultPath: draft.dir })
                .then((path) => {
                  if (typeof path === 'string') change(key, path)
                })
                .catch((failure) => toast(errorText(failure), 'error'))
            }
          >
            <FolderOpen size={16} />
          </Button>
        </div>
      )
    if (/(?:Secret|password)$/i.test(key))
      return (
        <div className="directory-field">
          <Input
            aria-label={title}
            type={revealSecrets ? 'text' : 'password'}
            value={String(current ?? '')}
            onChange={(event) => change(key, event.target.value)}
          />
          <Button variant="secondary" onClick={() => setRevealSecrets((value) => !value)}>
            {revealSecrets ? t('Hide', '隐藏') : t('Show', '显示')}
          </Button>
        </div>
      )
    if (['btTracker', 'btPeerBlocklistCustomRules', 'ed2kServer', 'proxy.bypass'].includes(key)) {
      return (
        <Textarea
          aria-label={title}
          rows={3}
          value={String(current ?? '')}
          onChange={(event) => change(key, event.target.value)}
        />
      )
    }
    return (
      <Input aria-label={title} value={String(current ?? '')} onChange={(event) => change(key, event.target.value)} />
    )
  }

  const actions: Record<
    string,
    { label: string; action: () => Promise<unknown>; dangerous?: boolean; report?: boolean }[] | undefined
  > = {
    backups: [
      { label: t('Export settings', '导出设置'), action: exportBackup, report: false },
      { label: t('Import settings', '导入设置'), action: importBackup, report: false },
    ],
    blocklist: [{ label: t('Sync peer blocklist', '同步节点黑名单'), action: () => invoke('sync_bt_peer_blocklist') }],
    'ed2k-bootstrap': [
      {
        label: t('Sync bootstrap files', '同步引导文件'),
        action: () =>
          invoke('sync_ed2k_bootstrap_files', {
            serverMetUrl: draft.ed2kServerMetUrl,
            nodesDatUrl: draft.ed2kNodesDatUrl,
            proxy: null,
          }),
      },
    ],
    engine: [
      {
        label: t('Copy engine configuration path', '复制引擎配置路径'),
        action: async () => writeText(await invoke<string>('get_engine_conf_path')),
      },
    ],
    database: [
      {
        label: t('Check history database', '检查历史数据库'),
        action: async () => toast(await invoke<string>('history_check_integrity')),
        report: false,
      },
      { label: t('Reset history database', '重置历史数据库'), action: () => invoke('database_reset'), dangerous: true },
    ],
    logs: [
      {
        label: t('Export diagnostic logs', '导出诊断日志'),
        action: async () => {
          const path = await selectSavePath({
            defaultPath: 'faster-diagnostics.zip',
            filters: [{ name: 'ZIP', extensions: ['zip'] }],
          })
          if (path) {
            await invoke('export_diagnostic_logs', { savePath: path })
            toast(t('Diagnostic file saved.', '诊断文件已保存。'), 'success')
          }
        },
        report: false,
      },
      { label: t('Clear log file', '清空日志'), action: () => invoke('clear_log_file'), dangerous: true },
    ],
  }

  const term = search.trim().toLocaleLowerCase()
  const currentPlatform = platform()
  const previousEngine = buildSystemConfigFromAppConfig(config)
  const nextEngine = buildSystemConfigFromAppConfig(draft)
  const restartEngine =
    draft.aria2LogLevel !== config.aria2LogLevel ||
    needRestartKeys.some((key) => nextEngine[key] !== previousEngine[key])
  const detectProxyLabel = settingText('preferences.detect-system-proxy') ?? t('Detect system proxy', '检测系统代理')
  const matches = (value?: string) => value?.toLocaleLowerCase().includes(term) ?? false
  const results = (term ? settingsPageOrder : [tab]).flatMap((group) =>
    settingsPages[group]
      .map((section) => {
        const title = settingText(section.title) ?? section.id
        const wholeSection = !term || matches(title) || matches(labels[group])
        const fields = section.fields.filter(([key, legacy, hint]) => {
          if (currentPlatform !== 'linux' && key === 'hardwareRendering') return false
          if (currentPlatform !== 'macos' && (key === 'dockBadgeSpeed' || key === 'hideDockOnMinimize')) return false
          if (currentPlatform === 'linux' && key === 'showProgressBar') return false
          if (section.id === 'proxy' && key !== 'proxy.mode') {
            if (draft.proxy.mode === 'direct') return false
            if (draft.proxy.mode === 'system' && key !== 'proxy.scope') return false
          }
          return wholeSection || matches(key) || matches(label(key, legacy)) || matches(settingText(hint))
        })
        const sectionActions = (actions[section.id] ?? []).filter((item) => wholeSection || matches(item.label))
        const canDetectProxy = section.id === 'proxy' && (wholeSection || matches(detectProxyLabel))
        return { id: section.id, group, title, fields, actions: sectionActions, canDetectProxy }
      })
      .filter((section) => section.fields.length || section.actions.length || section.canDetectProxy),
  )
  return (
    <Dialog
      open={visible}
      size="large"
      className="desktop-settings app-dialog"
      title={
        <>
          <span className="screen-reader-only">{t('Settings', '设置')}</span>
          <SearchField
            label={t('Search settings', '搜索设置')}
            value={search}
            onChange={setSearch}
            placeholder={t('Search settings', '搜索设置')}
          />
        </>
      }
      onClose={onClose}
      busy={saving}
      footer={
        <div className="settings-actions button-row">
          <span className={error ? 'form-error' : 'settings-feedback'} role={error ? 'alert' : 'status'}>
            {error || (!retryApply && dirty ? t('Unsaved changes', '有未保存的修改') : '')}
          </span>
          <Button
            variant="secondary"
            disabled={!dirty || saving || retryApply}
            onClick={() => {
              setDraft(config)
              setInvalidKey('')
              setError('')
            }}
          >
            {lookup(messages, 'preferences.undo-changes') || t('Undo changes', '撤销修改')}
          </Button>
          <Button variant="primary" loading={saving} disabled={!dirty || Boolean(activity)} onClick={() => void save()}>
            <Save size={15} />
            {retryApply
              ? t('Retry applying', '重试应用')
              : restartEngine
                ? t('Save and restart engine', '保存并重启引擎')
                : t('Save settings', '保存设置')}
          </Button>
        </div>
      }
    >
      <div className="preferences-page">
        <SettingsLayout
          value={tab}
          onChange={(value) => {
            const group = settingsPageOrder.find((page) => page === value)
            if (group) setTab(group)
            setSearch('')
          }}
          groups={[
            {
              id: 'settings',
              items: settingsPageOrder.map((group) => ({
                value: group,
                label: labels[group],
                icon: groupIcons[group],
              })),
            },
          ]}
        >
          <div className="settings-content" ref={scrollArea}>
            {results.map(({ id, group, title, fields, actions: sectionActions, canDetectProxy }) => (
              <Section
                key={id}
                title={term ? labels[group] + ' · ' + title : title}
                aside={
                  canDetectProxy && (
                    <Button
                      size="small"
                      variant="secondary"
                      disabled={Boolean(activity)}
                      loading={activity === detectProxyLabel}
                      onClick={() => void run(detectProxyLabel, detectProxy, false)}
                    >
                      {detectProxyLabel}
                    </Button>
                  )
                }
              >
                {!!fields.length && (
                  <SettingsCard>
                    {fields.map(([key, legacy, hint]) => {
                      const name = label(key, legacy)
                      return (
                        <div key={key} data-setting-key={key} aria-invalid={invalidKey === key || undefined}>
                          <SettingRow
                            title={name}
                            controlWidth={key === 'taskRemovalBehavior' ? 280 : undefined}
                            description={
                              invalidKey === key
                                ? error
                                : settingText(
                                    key === 'proxy.mode' && draft.proxy.mode === 'system'
                                      ? 'preferences.proxy-source-system-hint'
                                      : hint,
                                  )
                            }
                          >
                            {fieldControl(key, name)}
                          </SettingRow>
                          {key === 'taskNotification' && visible && (
                            <NotificationSettings
                              messages={messages}
                              enabled={draft.taskNotification}
                              run={run}
                              busy={Boolean(activity)}
                            />
                          )}
                        </div>
                      )
                    })}
                  </SettingsCard>
                )}
                {!!sectionActions.length && (
                  <div className="settings-extra-actions">
                    {sectionActions.map((item) => (
                      <Button
                        key={item.label}
                        variant={item.dangerous ? 'ghost' : 'secondary'}
                        disabled={Boolean(activity)}
                        loading={activity === item.label}
                        onClick={() => {
                          if (item.dangerous) setActionConfirmation({ title: item.label, action: item.action })
                          else void run(item.label, item.action, item.report !== false)
                        }}
                      >
                        {item.label}
                      </Button>
                    ))}
                  </div>
                )}
                {id === 'ed2k-search' && !term && <Ed2kSearch config={config} text={t} />}
              </Section>
            ))}
            {!results.length && (
              <Placeholder variant="search" title={t('No matching settings', '没有匹配的设置')}>
                <Button size="small" variant="ghost" onClick={() => setSearch('')}>
                  {t('Clear search', '清除搜索')}
                </Button>
              </Placeholder>
            )}
          </div>
        </SettingsLayout>
        {actionConfirmation && (
          <Dialog
            open
            title={actionConfirmation.title}
            onClose={() => setActionConfirmation(null)}
            footer={
              <div className="button-row">
                <Button variant="secondary" onClick={() => setActionConfirmation(null)}>
                  {t('Cancel', '取消')}
                </Button>
                <Button
                  variant="primary"
                  onClick={() => {
                    const { title, action } = actionConfirmation
                    setActionConfirmation(null)
                    void run(title, action)
                  }}
                >
                  {t('Confirm', '确认')}
                </Button>
              </div>
            }
          >
            <p>{actionConfirmation.title}</p>
          </Dialog>
        )}
      </div>
    </Dialog>
  )
}
