import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Badge, Button, Input, NumberInput, Section, SettingsCard } from '@robert-stackflow/oneui'
import { ArrowDownToLine, Search } from 'lucide-react'
import type { AppConfig, Ed2kSearchResult, Ed2kSearchResults } from '@shared/types'
import { bytes, errorText, invoke } from './native'

export function Ed2kSearch({
  config,
  text: t,
}: {
  config: AppConfig
  text: (english: string, chinese: string) => string
}) {
  const [keyword, setKeyword] = useState('')
  const [minimum, setMinimum] = useState('')
  const [results, setResults] = useState<Ed2kSearchResult[]>([])
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const active = useRef<AbortController | null>(null)
  useEffect(() => () => active.current?.abort(), [])

  async function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!keyword.trim() || active.current) return
    const controller = new AbortController()
    active.current = controller
    let gid: string | undefined
    setResults([])
    setError('')
    setStatus('running')
    try {
      gid = await invoke<string>('aria2_ed2k_search', {
        keyword: keyword.trim(),
        options: minimum ? { 'min-source-count': minimum } : {},
      })
      const deadline = Date.now() + Math.max(10, config.ed2kSearchTimeout) * 1000
      while (!controller.signal.aborted && Date.now() < deadline) {
        const snapshot = await invoke<Ed2kSearchResults>('aria2_get_ed2k_search_results', { gid })
        if (controller.signal.aborted) break
        setResults(snapshot.results ?? [])
        if (snapshot.status && !['active', 'waiting', 'running', 'searching'].includes(snapshot.status)) break
        await new Promise((resolve) => setTimeout(resolve, 900))
      }
    } catch (failure) {
      if (!controller.signal.aborted) setError(errorText(failure))
    } finally {
      if (gid) await invoke('aria2_cleanup_ed2k_search', { gid }).catch(() => undefined)
      if (active.current === controller) active.current = null
      if (!controller.signal.aborted) setStatus('complete')
    }
  }

  return (
    <Section title={t('Search eD2k', '搜索 eD2k')}>
      <SettingsCard>
        <form className="ed2k-search" onSubmit={(event) => void search(event)}>
          <Input
            label={t('Search keyword', '关键词')}
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            required
          />
          <NumberInput
            nullable
            label={t('Minimum sources', '最少来源数')}
            min={0}
            value={minimum ? Number(minimum) : null}
            onChange={(value) => setMinimum(value === null ? '' : String(value))}
          />
          <div className="button-row">
            <Button variant="primary" type="submit" disabled={!keyword.trim() || status === 'running'}>
              <Search size={15} />
              {t('Search', '搜索')}
            </Button>
            {status === 'running' && (
              <Button
                variant="secondary"
                type="button"
                onClick={() => {
                  active.current?.abort()
                  setStatus('complete')
                }}
              >
                {t('Cancel', '取消')}
              </Button>
            )}
          </div>
        </form>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        {status === 'complete' && results.length === 0 && !error && <p>{t('No results.', '没有找到结果。')}</p>}
        {results.map((result, index) => (
          <div className="ed2k-result" key={result.hash ?? index}>
            <span className="wrap-text">{result.name || result.ed2kLink}</span>
            <Badge>{bytes(result.length || 0, config.iecSizeUnits)}</Badge>
            {result.ed2kLink && (
              <Button
                size="small"
                variant="secondary"
                onClick={() =>
                  void invoke('add_window_open', {
                    batch: { links: [result.ed2kLink] },
                  }).catch((failure) => setError(errorText(failure)))
                }
              >
                <ArrowDownToLine size={15} />
                {t('Download', '下载')}
              </Button>
            )}
          </div>
        ))}
      </SettingsCard>
    </Section>
  )
}
