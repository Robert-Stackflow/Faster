type DownloadCompletion = { finished: boolean; followedBy?: readonly string[] }

export function trackProgressCompletion(gids: readonly string[]) {
  const waiting = new Set(gids)
  const completed = new Set<string>()

  return async (read: (gid: string) => Promise<DownloadCompletion>, signal: AbortSignal) => {
    for (const gid of waiting) {
      if (signal.aborted) return false
      const current = await read(gid)
      if (signal.aborted || !current.finished) return false
      completed.add(gid)
      waiting.delete(gid)
      for (const following of current.followedBy ?? []) {
        if (!completed.has(following)) waiting.add(following)
      }
    }
    return !signal.aborted && completed.size > 0
  }
}
