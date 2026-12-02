import { useEffect, useState } from 'react'
import { LOCALE_CATALOG } from '@shared/localeCatalog'
import english from '@shared/locales/en-US/messages.json'
import chinese from '@shared/locales/zh-CN/messages.json'

const dictionaries = import.meta.glob('../shared/locales/*/messages.json', { import: 'default' })

export function loadDesktopMessages(locale: string) {
  const match = LOCALE_CATALOG.find(({ code }) => code.toLowerCase() === locale.toLowerCase())
  return match && dictionaries['../shared/locales/' + match.code + '/messages.json']?.()
}

export function lookup(messages: unknown, label: string): string | undefined {
  let value = messages
  for (const segment of label.split('.')) {
    if (typeof value !== 'object' || value === null) return undefined
    // Read a dynamic JSON key only after checking that the parent is an object.
    value = (value as Record<string, unknown>)[segment]
  }
  return typeof value === 'string' && !value.includes('{') ? value : undefined
}

export function useDesktopLabels(locale: string) {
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
  const fallback = locale.toLowerCase().startsWith('zh') ? chinese : english
  return (key: string) =>
    (localized?.locale === locale && lookup(localized.messages, key)) || lookup(fallback, key) || lookup(english, key)
}
