import { LOCALE_CATALOG } from '@shared/localeCatalog'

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
