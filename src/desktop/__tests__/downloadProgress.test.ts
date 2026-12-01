import { describe, expect, it } from 'vitest'
import { getDownloadPieces, pieceGroups } from '../downloadPieces'

describe('download piece map', () => {
  it('reads most-significant bits first and ignores protocol padding', () => {
    expect(pieceGroups('a8', 5)).toEqual([1, 0, 1, 0, 1])
    expect(pieceGroups('f', 5)).toEqual([])
  })
  it('preserves partial groups in large transfers', () => {
    expect(pieceGroups('a'.repeat(24), 96)).toEqual(Array(48).fill(0.5))
  })

  it('compresses the same bitmap for a narrow table cell', () => {
    expect(pieceGroups('a'.repeat(24), 96, 24)).toEqual(Array(24).fill(0.5))
  })

  it('retains the measured pieces when a later status omits them', () => {
    const pieces = getDownloadPieces({ numPieces: '8', pieceLength: '1024', bitfield: 'f0' })
    expect(getDownloadPieces({}, pieces)).toEqual({ count: 8, length: 1024, field: 'f0' })
    expect(getDownloadPieces({ numPieces: '16' }, pieces)).toEqual({ count: 16, length: 0, field: '' })
  })
})
