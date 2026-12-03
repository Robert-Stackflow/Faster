import { Disc3, File, FileArchive, ListMusic, Smartphone } from 'lucide-react'
import { describe, expect, it } from 'vitest'
import { fileAppearance, fileTypeLabel } from '@shared/task-ui/fileAppearance'

describe('task file appearance', () => {
  it.each([
    ['CloudOTP.aab', 'app', Smartphone],
    ['ubuntu.ISO', 'disk', Disc3],
    ['backup.tar.zst', 'archive', FileArchive],
    ['https://example.com/live.m3u8?signature=part.zip#source', 'video', ListMusic],
    ['episode#1.m3u8', 'video', ListMusic],
    ['opaque', 'file', File],
  ])('uses the recognized file type for %s', (name, kind, icon) => {
    expect(fileAppearance(name)).toMatchObject({ kind, icon })
  })

  it('uses the same type for the icon and label', () => {
    expect(fileTypeLabel('CloudOTP.AAB', (_en, zh) => zh)).toBe('Android 应用包')
  })
})
