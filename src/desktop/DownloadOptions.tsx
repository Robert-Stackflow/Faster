import { useState } from 'react'
import { Accordion, FormField, Input, NumberInput, Select, Tabs, Textarea } from '@robert-stackflow/oneui'

type Props = {
  single: boolean
  filename: string
  onFilename: (name: string) => void
  options: Record<string, string>
  onOption: (key: string, value: string) => void
  defaultFormat: string
  text: (english: string, chinese: string) => string
}

export function DownloadOptions({ single, filename, onFilename, options, onOption, defaultFormat, text: t }: Props) {
  const [open, setOpen] = useState(false)
  const [tab, setTab] = useState('transfer')
  const title = t('Advanced options', '高级选项')
  function input(key: string, label: string, placeholder?: string) {
    return (
      <Input
        label={label}
        type={key.endsWith('-passwd') ? 'password' : 'text'}
        placeholder={placeholder}
        value={options[key] ?? ''}
        onChange={(event) => onOption(key, event.target.value)}
      />
    )
  }
  function count(key: string, label: string, max?: number) {
    return (
      <FormField label={label}>
        <NumberInput
          nullable
          fullWidth
          label={label}
          min={1}
          max={max}
          placeholder={t('Default', '默认')}
          value={options[key] ? Number(options[key]) : null}
          onChange={(value) => onOption(key, value === null ? '' : String(value))}
        />
      </FormField>
    )
  }
  return (
    <section className="download-options">
      <Accordion title={title} open={open} onChange={setOpen}>
        <Tabs
          value={tab}
          onChange={setTab}
          label={title}
          tabs={[
            {
              id: 'transfer',
              label: t('Transfer', '传输'),
              content: (
                <div className="download-option-grid">
                  {count('split', t('Segments', '分段数'), 64)}
                  {count('max-connection-per-server', t('Connections per server', '单服务器连接数'))}
                  {input('max-download-limit', t('Download limit', '下载限速'), t('e.g. 2M', '如 2M'))}
                  {input('max-upload-limit', t('Upload limit', '上传限速'), t('e.g. 512K', '如 512K'))}
                </div>
              ),
            },
            {
              id: 'file',
              label: t('File', '文件'),
              content: (
                <div className="download-option-grid">
                  {single && (
                    <div className="option-full">
                      <Input
                        label={t('File name', '文件名')}
                        placeholder={t('Original file name', '使用原文件名')}
                        value={filename}
                        onChange={(e) => onFilename(e.target.value)}
                      />
                    </div>
                  )}
                  <FormField label={t('Media format', '媒体封装')}>
                    <Select
                      label={t('Media format', '媒体封装')}
                      value={options['media-format'] || defaultFormat}
                      options={[
                        { value: 'mp4', label: 'MP4' },
                        { value: 'mkv', label: 'MKV' },
                      ]}
                      onChange={(value) => onOption('media-format', value)}
                    />
                  </FormField>
                  {input('checksum', t('Checksum', '校验值'))}
                </div>
              ),
            },
            {
              id: 'request',
              label: t('Request', '请求'),
              content: (
                <div className="download-option-grid">
                  <div className="option-full">{input('referer', 'Referer')}</div>
                  <div className="option-full">{input('user-agent', 'User-Agent')}</div>
                  {input('http-user', t('HTTP username', 'HTTP 用户名'))}
                  {input('http-passwd', t('HTTP password', 'HTTP 密码'))}
                  <div className="option-full">
                    <Textarea
                      label={t('Request headers', '请求头')}
                      rows={2}
                      value={options.header ?? ''}
                      onChange={(e) => onOption('header', e.target.value)}
                    />
                  </div>
                </div>
              ),
            },
            {
              id: 'proxy',
              label: t('Proxy', '代理'),
              content: (
                <div className="download-option-grid">
                  <div className="option-full">{input('all-proxy', t('Proxy address', '代理地址'))}</div>
                  {input('all-proxy-user', t('Username', '用户名'))}
                  {input('all-proxy-passwd', t('Password', '密码'))}
                </div>
              ),
            },
          ]}
        />
      </Accordion>
    </section>
  )
}
