import { extractDecodedFilename, normalizeUriLine, normalizeUriLines, safeFilename } from '@shared/utils/batchHelpers'
import { metadataSource, type AddSource } from './native'

export function appendDownloadLinks(existing: string, incoming: string) {
  const present = new Set(normalizeUriLines(existing))
  const additions = normalizeUriLines(incoming).filter((uri) => !present.has(uri))
  if (!additions.length) return existing
  const separator = existing && !existing.endsWith('\n') ? '\n' : ''
  return existing + separator + additions.join('\n')
}

export function validSource(value: string) {
  if (/^magnet:/i.test(value)) {
    try {
      return new URL(value).searchParams
        .getAll('xt')
        .some((x) => /^urn:(btih:(?:[a-f0-9]{40}|[a-z2-7]{32})|btmh:1220[a-f0-9]{64})$/i.test(x))
    } catch {
      return false
    }
  }
  if (/^ed2k:/i.test(value)) return /^ed2k:\/\/\|file\|[^|]+\|\d+\|[a-f0-9]{32}\|(?:[^\r\n]*\|)?\/$/i.test(value)
  if (/^thunder:/i.test(value)) return /^thunder:\/\/[a-z0-9+/]+=*$/i.test(value)
  try {
    const url = new URL(value)
    return (
      /^[a-z]+:\/\//i.test(value) &&
      !!url.hostname &&
      ['http:', 'https:', 'ftp:', 'ftps:', 'ftpes:', 'sftp:'].includes(url.protocol) &&
      !/[\s\\]/.test(value)
    )
  } catch {
    return false
  }
}
export function sourceId(item: AddSource) {
  return item.kind === 'uri'
    ? 'uri:' + (item.context?.requestId || item.uri)
    : item.kind === 'metalink'
      ? 'metalink-path:' + item.path
      : item.payload
        ? 'torrent-data:' + item.payload
        : item.context
          ? 'torrent-url:' + (item.context.requestId || item.context.url)
          : 'torrent-path:' + item.path
}

export function downloadFileName(item: Extract<AddSource, { kind: 'uri' }>, edited?: string, probed?: string) {
  const suggested = item.context?.filename || probed || extractDecodedFilename(item.uri)
  const explicit = edited?.trim() || item.context?.filename
  return { suggested, output: explicit ? safeFilename(explicit) : '' }
}

export function prepareSources(
  links: string,
  initial: AddSource[],
  picked: string[],
  omitted: Set<string>,
  submitted: Set<string>,
) {
  const pending = new Map<string, AddSource>()
  const invalidLines: number[] = []
  const invalidInitial: AddSource[] = []
  const captured = new Set<string>()
  function add(item: AddSource) {
    const id = sourceId(item)
    if (!submitted.has(id) && !pending.has(id)) pending.set(id, item)
  }
  for (const raw of initial) {
    const item = raw.kind === 'uri' ? { ...raw, uri: normalizeUriLine(raw.uri) } : raw
    if (omitted.has(sourceId(item))) continue
    if (item.kind === 'uri') {
      if (!validSource(item.uri)) {
        invalidInitial.push(item)
        continue
      }
      captured.add(item.uri)
    }
    add(item)
  }
  links.split(/\r?\n/).forEach((line, index) => {
    const uri = normalizeUriLine(line)
    if (!uri) return
    if (!validSource(uri)) invalidLines.push(index + 1)
    else if (!captured.has(uri)) add({ kind: 'uri', uri })
  })
  for (const path of picked) add(metadataSource(path))
  // Keep a single-file preview. A typed batch already has an editable list.
  const listed = [...pending].filter(([, item]) => pending.size === 1 || item.kind !== 'uri' || captured.has(item.uri))
  return { pending, listed, invalidLines, invalidInitial }
}
