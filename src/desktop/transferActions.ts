import { useCallback, useEffect, useRef, useState } from 'react'
import type { Aria2Task } from '@shared/types'
import { commands } from './native'

type Action = 'pause' | 'resume'
type PendingAction = { action: Action; accepted: boolean; timeout?: ReturnType<typeof setTimeout> }

const CONFIRMATION_TIMEOUT = 6000

export function transferActionSettled(action: Action, status: Aria2Task['status']) {
  if (status === 'complete' || status === 'error' || status === 'removed') return true
  return action === 'pause' ? status === 'paused' : status === 'waiting' || status === 'active'
}

export function waitingForConnection(
  task: Pick<
    Aria2Task,
    'status' | 'connections' | 'downloadSpeed' | 'verifyIntegrityPending' | 'bittorrent' | 'ed2k' | 'media'
  >,
) {
  return (
    task.status === 'active' &&
    task.connections === '0' &&
    task.downloadSpeed === '0' &&
    task.verifyIntegrityPending !== 'true' &&
    !task.bittorrent &&
    !task.ed2k &&
    !task.media
  )
}

export function transferActionLabel(action: Action, text: (english: string, chinese: string) => string) {
  return action === 'pause' ? text('Pausing…', '正在暂停…') : text('Resuming…', '正在恢复…')
}

export function useTransferActions(
  snapshot: readonly Aria2Task[],
  onAccepted: () => void,
  onError: (error: unknown) => void,
) {
  const running = useRef(new Map<string, PendingAction>())
  const [pending, setPending] = useState<ReadonlyMap<string, Action>>(() => new Map())
  const publish = useCallback(() => {
    setPending(new Map(Array.from(running.current, ([gid, entry]): [string, Action] => [gid, entry.action])))
  }, [])

  const finish = useCallback(
    (gid: string, entry: PendingAction) => {
      if (running.current.get(gid) !== entry) return
      clearTimeout(entry.timeout)
      running.current.delete(gid)
      publish()
    },
    [publish],
  )

  useEffect(() => {
    const operations = running.current
    return () => {
      for (const entry of operations.values()) clearTimeout(entry.timeout)
      operations.clear()
    }
  }, [])

  useEffect(() => {
    if (!pending.size) return
    for (const task of snapshot) {
      const entry = running.current.get(task.gid)
      if (entry?.accepted && transferActionSettled(entry.action, task.status)) finish(task.gid, entry)
    }
  }, [finish, pending, snapshot])

  async function run(gid: string, action: Action) {
    if (running.current.has(gid)) return
    const entry: PendingAction = { action, accepted: false }
    running.current.set(gid, entry)
    publish()
    try {
      await commands[action](gid)
      if (running.current.get(gid) !== entry) return
      entry.accepted = true
      entry.timeout = setTimeout(() => finish(gid, entry), CONFIRMATION_TIMEOUT)
      publish()
      onAccepted()
    } catch (error) {
      if (running.current.get(gid) === entry) {
        finish(gid, entry)
        onError(error)
      }
    }
  }

  return { pending, run }
}
