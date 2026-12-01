import { Input, NumberInput, PasswordField, Section, SettingRow, Textarea } from '@robert-stackflow/oneui'

const numericOptions = ['split', 'max-connection-per-server'] as const

export function validTaskOptionNumbers(changes: Record<string, string>) {
  return numericOptions.every((key) => {
    if (!(key in changes)) return true
    const value = Number(changes[key])
    return Number.isSafeInteger(value) && value > 0 && (key !== 'split' || value <= 64)
  })
}

export function TaskOptions({
  values,
  onChange,
  disabled,
  text: t,
}: {
  values: Record<string, string>
  onChange(key: string, value: string): void
  disabled: boolean
  text: (english: string, chinese: string) => string
}) {
  function input(key: string, label: string, placeholder?: string) {
    const id = 'task-option-' + key
    const value = values[key] ?? ''
    return (
      <SettingRow title={label} controlId={id} controlWidth="min(100%, 340px)">
        {key.endsWith('-passwd') ? (
          <PasswordField
            id={id}
            value={value}
            disabled={disabled}
            autoComplete="off"
            onChange={(value) => onChange(key, value)}
          />
        ) : (
          <Input
            id={id}
            value={value}
            placeholder={placeholder}
            disabled={disabled}
            onChange={(event) => onChange(key, event.target.value)}
          />
        )}
      </SettingRow>
    )
  }

  function count(key: (typeof numericOptions)[number], label: string, max?: number) {
    const id = 'task-option-' + key
    const value = Number(values[key])
    return (
      <SettingRow title={label} controlId={id} controlWidth="min(100%, 340px)">
        <NumberInput
          id={id}
          label={label}
          nullable
          fullWidth
          value={Number.isSafeInteger(value) && value > 0 ? value : null}
          min={1}
          max={max}
          disabled={disabled}
          onChange={(next) => onChange(key, next === null ? '' : String(next))}
        />
      </SettingRow>
    )
  }

  return (
    <div className="inspector-options">
      <Section title={t('Transfer', '传输')} headingLevel={3} contentLayout="settings">
        {input('max-download-limit', t('Download limit', '下载限速'), '0')}
        {input('max-upload-limit', t('Upload limit', '上传限速'), '0')}
        {count('split', t('Segments', '分段数'), 64)}
        {count('max-connection-per-server', t('Connections per server', '单服务器连接数'))}
        {input('checksum', t('Checksum', '校验值'))}
      </Section>
      <Section title={t('Proxy', '代理')} headingLevel={3} contentLayout="settings">
        {input('all-proxy', t('Proxy address', '代理地址'))}
        {input('all-proxy-user', t('Username', '用户名'))}
        {input('all-proxy-passwd', t('Password', '密码'))}
      </Section>
      <Section title={t('HTTP request', 'HTTP 请求')} headingLevel={3} contentLayout="settings">
        {input('referer', 'Referer')}
        {input('user-agent', 'User-Agent')}
        <SettingRow
          title={t('Request headers', '请求头')}
          controlId="task-option-header"
          controlWidth="min(100%, 340px)"
          align="start"
        >
          <Textarea
            id="task-option-header"
            rows={3}
            value={values.header ?? ''}
            disabled={disabled}
            onChange={(event) => onChange('header', event.target.value)}
          />
        </SettingRow>
        {input('http-user', t('HTTP username', 'HTTP 用户名'))}
        {input('http-passwd', t('HTTP password', 'HTTP 密码'))}
      </Section>
    </div>
  )
}
