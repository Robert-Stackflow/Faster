/** Native task paths. */
import type { Aria2Task } from '@shared/types'

/** Prefer the first selected file from the native task snapshot. */
export function resolveTaskFilePath(task: Aria2Task): string | null {
  const files = task.files
  if (!files || files.length === 0) return null
  return (files.find((file) => file.selected === 'true') ?? files[0])?.path ?? null
}
