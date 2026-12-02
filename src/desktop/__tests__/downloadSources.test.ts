import { describe, expect, it } from 'vitest'
import { appendDownloadLinks, downloadFileName, prepareSources, validSource } from '../downloadSources'
import { fromInputs, type AddSource } from '../native'

describe('download source planning', () => {
  it('prefills copied links and adds later links without overwriting an edited draft', () => {
    const first = 'https://example.org/one.zip'
    const second = 'https://example.org/two.zip'
    expect(appendDownloadLinks('', first)).toBe(first)
    const draft = first + '\nediting this line\n'
    expect(appendDownloadLinks(draft, first + '\n' + second)).toBe(draft + second)
  })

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
    expect(first.listed.map(([id]) => id)).toEqual(['uri:' + uri, 'torrent-path:a.torrent', 'torrent-path:b.torrent'])
    const retry = prepareSources(
      links,
      sources,
      ['a.torrent', 'b.torrent'],
      new Set(),
      new Set(['uri:' + uri, 'torrent-path:a.torrent']),
    )
    expect([...retry.pending.keys()]).toEqual(['uri:magnet:?xt=urn:btih:' + 'Z'.repeat(32), 'torrent-path:b.torrent'])
  })
  it('keeps a single typed file preview without duplicating an editable batch', () => {
    const first = 'https://example.org/one.zip'
    const second = 'https://example.org/two.zip'
    const plan = (links: string) => prepareSources(links, [], [], new Set(), new Set())
    expect(plan(first).listed).toHaveLength(1)
    const batch = plan([first, second].join('\n'))
    expect(batch.listed).toHaveLength(0)
    expect(batch.pending.size).toBe(2)
  })
  it('reports malformed external links and allows their removal', () => {
    const item: AddSource = { kind: 'uri', uri: 'https:example.org' }
    expect(prepareSources('', [item], [], new Set(), new Set()).invalidInitial).toEqual([item])
    expect(prepareSources('', [item], [], new Set(['uri:' + item.uri]), new Set()).invalidInitial).toEqual([])
    expect(validSource('ed2k://|file|a|10|' + 'a'.repeat(32) + '|/extra')).toBe(false)
  })

  it('keeps browser torrent handoffs separate even when the filenames match', () => {
    const url = 'https://example.org/linux.torrent'
    const inputs = ['one', 'two'].map((requestId) => ({ url, requestId, filename: 'linux.torrent', openTorrent: true }))
    const plan = prepareSources('', fromInputs({ inputs }), [], new Set(), new Set())
    expect([...plan.pending.keys()]).toEqual(['torrent-url:one', 'torrent-url:two'])
    expect(fromInputs({ inputs: [{ url }] })).toEqual([{ kind: 'uri', uri: url, context: { url } }])
  })

  it('uses the edited name as the output and keeps a probe result as a suggestion', () => {
    const uri = 'https://example.org/download?id=123'
    const manual = { kind: 'uri', uri } as const
    expect(downloadFileName(manual, undefined, 'sample.pdf')).toEqual({ suggested: 'sample.pdf', output: '' })
    expect(downloadFileName(manual, ' receipt:2026.pdf ', 'sample.pdf').output).toBe('receipt_2026.pdf')
    const captured = { ...manual, context: { url: uri, filename: 'original.pdf' } }
    expect(downloadFileName(captured, 'renamed.pdf').output).toBe('renamed.pdf')
    expect(downloadFileName(captured, '  ').output).toBe('original.pdf')
  })
})

it('keeps local Metalink imports separate from URLs and skips submitted manifests on retry', () => {
  const manifest = 'C:\\downloads\\bundle.META4'
  const remote = 'https://example.org/bundle.meta4'
  const first = prepareSources(remote, [], [manifest, manifest], new Set(), new Set())
  expect([...first.pending.values()]).toEqual([
    { kind: 'uri', uri: remote },
    { kind: 'metalink', path: manifest },
  ])
  const retry = prepareSources(remote, [], [manifest], new Set(), new Set(['metalink-path:' + manifest]))
  expect([...retry.pending.values()]).toEqual([{ kind: 'uri', uri: remote }])
})
