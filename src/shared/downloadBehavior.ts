export const DOWNLOAD_BEHAVIORS = ['confirm', 'background', 'progress', 'show'] as const

export type DownloadBehavior = (typeof DOWNLOAD_BEHAVIORS)[number]

export function isDownloadBehavior(value: unknown): value is DownloadBehavior {
  return DOWNLOAD_BEHAVIORS.some((behavior) => behavior === value)
}
