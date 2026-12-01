import type { Aria2Task } from '@shared/types'

export type DownloadPieces = { count: number; length: number; field: string }

export function getDownloadPieces(
  task: Pick<Aria2Task, 'numPieces' | 'pieceLength' | 'bitfield'>,
  previous?: DownloadPieces,
): DownloadPieces | undefined {
  const count = Number(task.numPieces)
  if (!Number.isSafeInteger(count) || count <= 0) return previous
  const matching = previous?.count === count ? previous : undefined
  const length = Number(task.pieceLength)
  return {
    count,
    length: Number.isSafeInteger(length) && length > 0 ? length : (matching?.length ?? 0),
    field: typeof task.bitfield === 'string' && task.bitfield ? task.bitfield : (matching?.field ?? ''),
  }
}

export function pieceGroups(bitmap: string, pieces: number, limit = 48) {
  if (!Number.isSafeInteger(pieces) || pieces < 1 || bitmap.length * 4 < pieces || !/^[a-f0-9]+$/i.test(bitmap))
    return []
  const groups = Math.min(limit, pieces)
  return Array.from({ length: groups }, (_, index) => {
    const start = Math.floor((index * pieces) / groups)
    const end = Math.floor(((index + 1) * pieces) / groups)
    let done = 0
    for (let i = start; i < end; i++) done += (parseInt(bitmap[Math.floor(i / 4)], 16) >> (3 - (i % 4))) & 1
    return done / (end - start)
  })
}
