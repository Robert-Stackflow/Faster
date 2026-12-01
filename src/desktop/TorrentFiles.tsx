import { useMemo, useState } from 'react'
import { Checkbox, Combobox, Pagination, SearchField, TreeTable } from '@robert-stackflow/oneui'
import { buildBtFileTree, type BtFileTreeRow } from '@shared/utils/btFileTree'
import type { BtFilePriority, BtFileSelectionItem } from '@shared/types'
import { bytes } from './native'
type Props = {
  files: BtFileSelectionItem[]
  selected: number[]
  change: (ids: number[]) => void
  iec: boolean
  text: (en: string, zh: string) => string
  priorities?: Record<number, BtFilePriority>
  setPriority?: (index: number, value: BtFilePriority) => void
}
export function TorrentFiles({ files, selected, change, iec, text: t, priorities, setPriority }: Props) {
  const [query, setQuery] = useState(''),
    [page, setPage] = useState(1)
  const filtered = useMemo(
    () => files.filter((f) => f.path.toLowerCase().includes(query.trim().toLowerCase())),
    [files, query],
  )
  const current = Math.min(page, Math.max(1, Math.ceil(filtered.length / 80)))
  const rows = useMemo(() => buildBtFileTree(filtered.slice((current - 1) * 80, current * 80)), [filtered, current])
  const checked = new Set(selected)
  function indices(row: BtFileTreeRow): number[] {
    return row.index === undefined ? (row.children || []).flatMap(indices) : [row.index]
  }
  function toggle(ids: number[], value: boolean) {
    const next = new Set(selected)
    ids.forEach((id) => (value ? next.add(id) : next.delete(id)))
    change([...next])
  }
  function box(label: string, ids: number[]) {
    const count = ids.filter((id) => checked.has(id)).length
    return (
      <Checkbox
        label={label}
        checked={!!ids.length && count === ids.length}
        indeterminate={count > 0 && count < ids.length}
        onChange={(v) => toggle(ids, v)}
      />
    )
  }
  return (
    <div className="torrent-picker">
      {files.length > 30 && (
        <SearchField
          label={t('Search files', '搜索文件')}
          value={query}
          onChange={(v) => {
            setQuery(v)
            setPage(1)
          }}
        />
      )}
      <div className="torrent-summary">
        {box(t('Select page', '全选本页'), rows.flatMap(indices))}
        <span>
          {selected.length}/{files.length} ·{' '}
          {bytes(
            files.reduce((sum, f) => sum + (checked.has(f.index) ? f.length : 0), 0),
            iec,
          )}
        </span>
      </div>
      <TreeTable
        key={current + query}
        label={t('Torrent files', '种子文件')}
        rows={rows}
        rowKey={(r) => r.key}
        getChildren={(r) => r.children}
        rowLabel={(r) => r.name}
        treeColumn="file"
        defaultExpandAll
        density="compact"
        columns={[
          { key: 'file', title: t('File', '文件'), render: (r) => box(r.name, indices(r)) },
          { key: 'size', title: t('Size', '大小'), render: (r) => bytes(r.length, iec) },
          ...(setPriority
            ? [
                {
                  key: 'priority',
                  title: t('Priority', '优先级'),
                  render: (r: BtFileTreeRow) =>
                    r.index !== undefined && (
                      <Combobox
                        mode="input"
                        allowCustomValue={false}
                        label={r.name + ' ' + t('Priority', '优先级')}
                        value={priorities?.[r.index] || 'normal'}
                        options={[
                          { value: 'normal', label: t('Normal', '普通') },
                          { value: 'high', label: t('High', '高') },
                          { value: 'top', label: t('Highest', '最高') },
                        ]}
                        onChange={(v) => {
                          if (r.index !== undefined && (v === 'high' || v === 'normal' || v === 'top'))
                            setPriority(r.index, v)
                        }}
                      />
                    ),
                },
              ]
            : []),
        ]}
      />
      {filtered.length > 80 && (
        <Pagination compact page={current} pageSize={80} total={filtered.length} onPageChange={setPage} />
      )}
    </div>
  )
}
