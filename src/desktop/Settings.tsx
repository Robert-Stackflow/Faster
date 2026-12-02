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
import { Ed2kSearch } from './Ed2kSearch'
import { PROXY_SCOPE_OPTIONS } from '@shared/constants'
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
import { errorText, invoke, saveConfig } from './native'
import { settingsFields } from './settingsFields'

type Translate = (english: string, chinese: string) => string
type Group = keyof typeof settingsFields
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
function topic(group: Group, key: string, t: Translate) {
  switch (group) {
    case 'general':
      if (key.startsWith('clipboard')) return t('Clipboard', '剪贴板')
      if (/notif/i.test(key)) return t('Notifications', '通知')
      if (/update/i.test(key)) return t('Updates', '更新')
      if (/window|tray|dock|login|closeBehavior|lightweight|resumeAll|showProgress/i.test(key))
        return t('Window and startup', '窗口与启动')
      return t('Appearance and language', '外观与语言')
    case 'downloads':
      if (/limit|schedule/i.test(key)) return t('Bandwidth', '带宽与限速')
      if (
        /share|sharing|delete|deletion|retention|clear|shutdown|postDownload|keepAwake|closeProgressOnComplete/i.test(
          key,
        )
      )
        return t('After downloading', '下载完成后')
      if (/dir|location|category|categories|allocation/i.test(key)) return t('Storage', '文件存储')
      return t('Transfer behavior', '传输行为')
    case 'network':
      return key.startsWith('proxy') ? t('Proxy', '代理') : t('Network requests', '网络请求')
    case 'bt':
      if (/blocklist/i.test(key)) return t('Peer blocklist', '节点屏蔽列表')
      if (/tracker/i.test(key)) return 'Trackers'
      if (/peer|port|transport|dht|connect|encryption|uploads/i.test(key)) return t('Peer connections', '节点连接')
      return t('Torrent behavior', '种子下载')
    case 'ed2k':
      return /bootstrap|server|nodesDat/i.test(key)
        ? t('Servers and bootstrap', '服务器与引导')
        : t('Transfer and connections', '传输与连接')
    case 'advanced':
      return key.startsWith('extension')
        ? t('Browser extension', '浏览器扩展')
        : /rpc|remote/i.test(key)
          ? t('Remote access', '远程访问')
          : t('Diagnostics and rendering', '诊断与渲染')
  }
}
const dictionaries = import.meta.glob('../shared/locales/*/messages.json', { import: 'default' })
const choices: Record<string, string[]> = {
  theme: ['auto', 'light', 'dark'],
  taskCardMode: ['full', 'compact'],
  closeBehavior: ['ask', 'tray', 'quit'],
  notificationClickAction: ['reveal', 'open'],
  sharingMode: ['limits', 'always'],
  mediaDefaultFormat: ['mp4', 'mkv'],
  fileAllocation: ['none', 'trunc', 'prealloc', 'falloc'],
  fileDeletionMode: ['trash', 'permanent'],
  'proxy.mode': ['direct', 'system', 'manual'],
  btTransport: ['both', 'tcp', 'utp'],
  btEncryption: ['preferred', 'required', 'disabled'],
  btBlocklistScope: ['peers', 'peers-and-trackers', 'all'],
  magnetFileSelectionPolicy: ['prompt', 'manual', 'download-all'],
  extensionDownloadBehavior: ['confirm', 'background', 'show'],
  extensionTorrentAction: ['open', 'save'],
  logLevel: ['trace', 'debug', 'info', 'warn', 'error', 'off'],
  aria2LogLevel: ['debug', 'info', 'notice', 'warn', 'error'],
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
  closeBehavior: ['When closing the window', '关闭窗口时'],
  notifyOnStart: ['Notify when a download starts', '下载开始时通知'],
  notifyOnComplete: ['Notify when a download finishes', '下载完成时通知'],
  'clipboard.types': ['Clipboard link types', '剪贴板链接类型'],
  deleteFilesWhenSkipConfirm: ['Also delete files if skipping confirmation', '跳过确认时同时删除文件'],
  newTaskStartPaused: ['Create downloads paused', '新任务默认暂停'],
  speedLimitEnabled: ['Enable speed limits', '启用限速'],
  maxOverallDownloadLimit: ['Global download speed limit', '全局下载限速'],
  maxOverallUploadLimit: ['Global upload speed limit', '全局上传限速'],
  maxDownloadLimit: ['Per-task download speed limit', '单任务下载限速'],
  maxUploadLimit: ['Per-task upload speed limit', '单任务上传限速'],
  speedScheduleEnabled: ['Schedule speed limits', '按时段限速'],
  fileCategories: ['File categories', '文件分类规则'],
  'proxy.mode': ['Proxy mode', '代理模式'],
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

function lookup(messages: unknown, label: string): string | undefined {
  let value = messages
  for (const segment of label.split('.')) {
    if (typeof value !== 'object' || value === null) return undefined
    value = (value as Item)[segment]
  }
  return typeof value === 'string' && !value.includes('{') ? value : undefined
}

function getField(config: AppConfig, key: string): FieldValue {
  const [head, tail] = key.split('.')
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
  const [feedback, setFeedback] = useState('')
  const [activity, setActivity] = useState('')
  const [actionConfirmation, setActionConfirmation] = useState<{
    title: string
    action: () => Promise<unknown>
  } | null>(null)
  const [messages, setMessages] = useState<unknown>(t('en', 'zh') === 'zh' ? chineseMessages : englishMessages)
  const locale = config.locale === 'auto' ? navigator.language : config.locale
  useEffect(() => {
    let current = true
    const match = LOCALE_CATALOG.find(({ code }) => code.toLowerCase() === locale.toLowerCase())
    const load = match && dictionaries['../shared/locales/' + match.code + '/messages.json']
    if (load)
      void load().then((value) => {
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
    return custom
      ? t(...custom)
      : lookup(messages, legacy) || lookup(englishMessages, legacy) || key.replace(/([a-z])([A-Z])/g, '$1 $2')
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
    return choices[key]?.map((value) => ({ value, label: t(value, optionLabels[value] ?? value) })) ?? null
  }
  function change(key: string, value: FieldValue) {
    setInvalidKey('')
    setError('')
    setFeedback('')
    setDraft((previous) => updateField(previous, key, value))
  }
  async function run(labelText: string, action: () => Promise<unknown>, commandFeedback = true) {
    if (activity) return
    setActivity(labelText)
    setError('')
    setFeedback('')
    try {
      await action()
      if (commandFeedback) setFeedback(labelText + t(' completed.', '已完成。'))
    } catch (failure) {
      setError(errorText(failure))
    } finally {
      setActivity('')
    }
  }

  async function detectProxy() {
    const proxy = await invoke<SystemProxyInfo | null>('get_system_proxy')
    if (!proxy) {
      setFeedback(t('No system proxy detected.', '没有检测到系统代理。'))
      return
    }
    if (proxy.isSocks) {
      setFeedback(t('The system proxy uses SOCKS.', '系统代理使用 SOCKS。'))
      return
    }
    setDraft((previous) => ({
      ...previous,
      proxy: { ...previous.proxy, server: proxy.server, bypass: proxy.bypass, mode: 'manual' },
    }))
    setFeedback(t('System proxy copied to the form.', '已把系统代理填入表单。'))
  }

  async function exportBackup() {
    const path = await selectSavePath({
      defaultPath: 'faster-settings.json',
      filters: [{ name: 'JSON', extensions: ['json'] }],
    })
    if (!path) return
    const content = JSON.stringify(buildSettingsBackup(config, await getVersion()), null, 2)
    await invoke('write_settings_backup_file', { path, content })
    setFeedback(t('Backup saved.', '设置备份已保存。'))
  }

  async function importBackup() {
    const path = await open({ multiple: false, filters: [{ name: 'JSON', extensions: ['json'] }] })
    if (typeof path !== 'string') return
    setDraft(parseSettingsBackup(await invoke<string>('read_settings_backup_file', { path })))
    setFeedback(t('Review the imported preferences, then save.', '请检查导入的设置，然后保存。'))
  }

  async function save() {
    const issues = validateAppConfigCandidate(draft)
    if (!draft.dir.trim() || issues.length) {
      const path = !draft.dir.trim() ? 'dir' : issues[0].path
      const group = configuredGroups.find(([, fields]) => fields.some(([key]) => key === path))
      setTab(group?.[0] ?? tab)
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
    setSaving(true)
    setError('')
    try {
      await saveConfig(draft, () => {
        setRetryApply(true)
      })
      if (retryApply || draft.logLevel !== config.logLevel) await invoke('set_app_log_level', { level: draft.logLevel })
      if (retryApply || draft.extensionApiPort !== config.extensionApiPort)
        await invoke('restart_http_api', { port: draft.extensionApiPort })
      if (retryApply || draft.openAtLogin !== config.openAtLogin)
        await invoke('sync_autostart', { enabled: draft.openAtLogin })
      setRetryApply(false)
      setFeedback('')
      setInvalidKey('')
      onSave(draft)
      onClose()
    } catch (failure) {
      setError(errorText(failure))
    } finally {
      setSaving(false)
    }
  }

  const configuredGroups = Object.entries(settingsFields) as [Group, readonly (readonly [string, string])[]][]
  const term = search.trim().toLocaleLowerCase()
  const results = configuredGroups
    .map(([group, fields]) => ({
      group,
      fields: fields.filter(
        ([key, legacy]) =>
          !search.trim() ||
          [key, label(key, legacy), labels[group], topic(group, key, t)].some((value) =>
            value.toLocaleLowerCase().includes(term),
          ),
      ),
    }))
    .filter(({ group, fields }) => fields.length && (search.trim() || group === tab))

  function fieldControl(key: string, title: string) {
    const current = getField(draft, key)
    const available = options(key)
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
          {PROXY_SCOPE_OPTIONS.map((entry) => (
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
                .catch((failure) => setError(errorText(failure)))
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

  const actions: Partial<
    Record<Group, { label: string; action: () => Promise<unknown>; dangerous?: boolean; report?: boolean }[]>
  > = {
    general: [
      { label: t('Export settings', '导出设置'), action: exportBackup, report: false },
      { label: t('Import settings', '导入设置'), action: importBackup, report: false },
    ],
    network: [{ label: t('Detect system proxy', '检测系统代理'), action: detectProxy, report: false }],
    bt: [{ label: t('Sync peer blocklist', '同步节点黑名单'), action: () => invoke('sync_bt_peer_blocklist') }],
    ed2k: [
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
    advanced: [
      {
        label: t('Copy engine configuration path', '复制引擎配置路径'),
        action: async () => writeText(await invoke<string>('get_engine_conf_path')),
      },
      {
        label: t('Check history database', '检查历史数据库'),
        action: async () => setFeedback(await invoke<string>('history_check_integrity')),
        report: false,
      },
      {
        label: t('Export diagnostic logs', '导出诊断日志'),
        action: async () => {
          const path = await selectSavePath({
            defaultPath: 'faster-diagnostics.zip',
            filters: [{ name: 'ZIP', extensions: ['zip'] }],
          })
          if (path) {
            await invoke('export_diagnostic_logs', { savePath: path })
            setFeedback(t('Diagnostic file saved.', '诊断文件已保存。'))
          }
        },
        report: false,
      },
      { label: t('Clear log file', '清空日志'), action: () => invoke('clear_log_file'), dangerous: true },
      { label: t('Reset history database', '重置历史数据库'), action: () => invoke('database_reset'), dangerous: true },
    ],
  }

  const matchingActions = search.trim()
    ? Object.values(actions)
        .flat()
        .filter((item) => item.label.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()))
    : actions[tab] || []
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
            {error
              ? (retryApply
                  ? t('Preferences saved. Retry applying changes.', '设置已写入，请重试应用更改。') + ' '
                  : '') + error
              : feedback || (dirty ? t('Unsaved changes', '有未保存的修改') : '')}
          </span>
          <Button
            variant="secondary"
            disabled={!dirty || saving || retryApply}
            onClick={() => {
              setDraft(config)
              setFeedback('')
              setInvalidKey('')
              setError('')
            }}
          >
            {t('Discard', '放弃修改')}
          </Button>
          <Button variant="primary" loading={saving} disabled={!dirty || Boolean(activity)} onClick={() => void save()}>
            <Save size={15} />
            {retryApply ? t('Retry applying', '重试应用') : t('Save settings', '保存设置')}
          </Button>
        </div>
      }
    >
      <div className="preferences-page">
        <SettingsLayout
          value={tab}
          onChange={(value) => {
            setTab(value as Group)
            setSearch('')
          }}
          groups={[
            {
              id: 'settings',
              items: configuredGroups.map(([group]) => ({
                value: group,
                label: labels[group],
                icon: groupIcons[group],
              })),
            },
          ]}
        >
          <div className="settings-content" ref={scrollArea}>
            {results.flatMap(({ group, fields }) => {
              const sections = new Map<string, typeof fields>()
              for (const field of fields) {
                const title = topic(group, field[0], t)
                const section = sections.get(title)
                if (section) section.push(field)
                else sections.set(title, [field])
              }
              return Array.from(sections, ([title, rows]) => (
                <Section key={group + title} title={term ? labels[group] + ' · ' + title : title}>
                  <SettingsCard>
                    {rows.map(([key, legacy]) => {
                      const name = label(key, legacy)
                      return (
                        <div key={key} data-setting-key={key} aria-invalid={invalidKey === key || undefined}>
                          <SettingRow title={name} description={invalidKey === key ? error : undefined}>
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
                </Section>
              ))
            })}
            {matchingActions.length > 0 && (
              <div className="settings-extra-actions">
                {matchingActions.map((item) => (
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
            {tab === 'ed2k' && !search && <Ed2kSearch config={config} text={t} />}
            {!results.length && !matchingActions.length && (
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
