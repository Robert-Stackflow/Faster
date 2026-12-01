import { describe, expect, it } from 'vitest'
import { prepareSources, validSource } from '../downloadSources'
import type { AddSource } from '../native'

describe('download source planning', () => {
  it('uses the same identities for pasted, captured, picked, and retried items', () => {
    const uri = 'https://example.org/file.zip'
    const sources: AddSource[] = [
      { kind: 'uri', uri },
      { kind: 'torrent', path: 'a.torrent' },
    ]
    const links = [uri, 'Z'.repeat(32), 'wrong'].join('\n')
    const first = prepareSources(links, sources, ['a.torrent', 'b.torrent'], new Set(), new Set())
    expect(first.invalidLines).toEqual([3])
    expect(first.pending.size).toBe(4)
    const retry = prepareSources(
      links,
      sources,
      ['a.torrent', 'b.torrent'],
      new Set(),
      new Set(['uri:' + uri, 'torrent-path:a.torrent']),
    )
    expect([...retry.pending.keys()]).toEqual(['uri:magnet:?xt=urn:btih:' + 'Z'.repeat(32), 'torrent-path:b.torrent'])
  })
  it('reports malformed external links and allows their removal', () => {
    const item: AddSource = { kind: 'uri', uri: 'https:example.org' }
    expect(prepareSources('', [item], [], new Set(), new Set()).invalidInitial).toEqual([item])
    expect(prepareSources('', [item], [], new Set(['uri:' + item.uri]), new Set()).invalidInitial).toEqual([])
    expect(validSource('ed2k://|file|a|10|' + 'a'.repeat(32) + '|/extra')).toBe(false)
  })
})
