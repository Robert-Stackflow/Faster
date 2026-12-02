import { invoke, observe } from './native'

export type UpdateDownloadProgress = {
  downloaded: number
  total?: number
}

type UpdateProgressEvent =
  | { event: 'Started'; data: { content_length: number } }
  | { event: 'Progress'; data: { downloaded: number } }
  | { event: 'Finished' }

export async function downloadAppUpdate(version: string, onProgress: (progress: UpdateDownloadProgress) => void) {
  const controller = new AbortController()
  let downloaded = 0
  let total: number | undefined
  try {
    await observe<UpdateProgressEvent>(
      'update-progress',
      (event) => {
        if (controller.signal.aborted || event.event === 'Finished') return
        if (event.event === 'Started') total = event.data.content_length || undefined
        else downloaded = event.data.downloaded
        onProgress({ downloaded, total })
      },
      controller.signal,
    )
    await invoke('download_update', { version })
  } finally {
    controller.abort()
  }
}
