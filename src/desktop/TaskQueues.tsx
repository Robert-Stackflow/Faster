import { useState } from 'react'
import { Button, Checkbox, Dialog, Input, Select } from '@robert-stackflow/oneui'
import { errorText, invoke } from './native'

type Text = (english: string, chinese: string) => string

type Schedule = { startMinute: number; stopMinute: number; weekdays: number }
type Queue = { id: string; name: string; schedule: Schedule | null }
export type TaskQueues = {
  queues: Queue[]
  assignments: Record<string, { queueId: string | null; pausedBySchedule: boolean }>
}
export type QueueDialog = { kind: 'manage' } | { kind: 'move'; gids: string[] }

export const listTaskQueues = () => invoke<TaskQueues>('list_task_queues')

const defaultSchedule: Schedule = { startMinute: 9 * 60, stopMinute: 17 * 60, weekdays: 127 }
const timeValue = (minute: number) =>
  [Math.floor(minute / 60), minute % 60].map((part) => String(part).padStart(2, '0')).join(':')

function parseTime(value: string): number | undefined {
  return /^\d{2}:\d{2}$/.test(value) ? Number(value.slice(0, 2)) * 60 + Number(value.slice(3)) : undefined
}

export function TaskQueuesDialog({
  queues,
  dialog,
  initialQueue,
  text: t,
  onSaved,
  onClose,
}: {
  queues: TaskQueues
  dialog: QueueDialog
  initialQueue: string
  text: Text
  onSaved: (queues: TaskQueues) => void
  onClose: () => void
}) {
  const original = queues.queues.find((queue) => queue.id === initialQueue)
  const moveQueue = dialog.kind === 'move' ? queues.assignments[dialog.gids[0]]?.queueId : undefined
  const [id, setId] = useState(dialog.kind === 'move' ? (moveQueue ?? '') : (original?.id ?? ''))
  const [name, setName] = useState(original?.name ?? '')
  const [scheduled, setScheduled] = useState(Boolean(original?.schedule))
  const [start, setStart] = useState(timeValue(original?.schedule?.startMinute ?? defaultSchedule.startMinute))
  const [stop, setStop] = useState(timeValue(original?.schedule?.stopMinute ?? defaultSchedule.stopMinute))
  const [weekdays, setWeekdays] = useState(original?.schedule?.weekdays ?? defaultSchedule.weekdays)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const startMinute = parseTime(start)
  const stopMinute = parseTime(stop)
  const incompleteSchedule =
    scheduled && (startMinute === undefined || stopMinute === undefined || startMinute === stopMinute || weekdays === 0)
  const weekdayLabel = new Intl.DateTimeFormat(t('en', 'zh-CN'), { weekday: 'short', timeZone: 'UTC' })

  function selectQueue(queueId: string) {
    setId(queueId)
    setError('')
    if (dialog.kind === 'move') return
    const queue = queues.queues.find((item) => item.id === queueId)
    const schedule = queue?.schedule ?? defaultSchedule
    setName(queue?.name ?? '')
    setScheduled(Boolean(queue?.schedule))
    setStart(timeValue(schedule.startMinute))
    setStop(timeValue(schedule.stopMinute))
    setWeekdays(schedule.weekdays)
  }

  async function save() {
    setBusy(true)
    setError('')
    try {
      if (dialog.kind === 'move') {
        await invoke('move_tasks_to_queue', { gids: dialog.gids, queueId: id || null })
      } else {
        const schedule =
          scheduled && startMinute !== undefined && stopMinute !== undefined
            ? { startMinute, stopMinute, weekdays }
            : null
        await invoke('save_task_queue', { id: id || null, name, schedule })
      }
      onSaved(await listTaskQueues())
      onClose()
    } catch (failure) {
      setError(errorText(failure))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open
      busy={busy}
      title={dialog.kind === 'move' ? t('Move to queue', '移至队列') : t('Manage queues', '管理队列')}
      onClose={onClose}
      footer={
        <Button
          variant="primary"
          disabled={busy || (dialog.kind === 'manage' && (!name.trim() || incompleteSchedule))}
          onClick={() => void save()}
        >
          {dialog.kind === 'move' ? t('Move', '移动') : t('Save', '保存')}
        </Button>
      }
    >
      <div className="task-queue-form">
        <Select
          label={t('Queue', '队列')}
          value={id}
          options={[
            { value: '', label: dialog.kind === 'move' ? t('Unassigned', '未分配') : t('New queue', '新建队列') },
            ...queues.queues.map((queue) => ({ value: queue.id, label: queue.name })),
          ]}
          disabled={busy}
          onChange={selectQueue}
        />
        {dialog.kind === 'manage' && (
          <>
            <Input
              label={t('Queue name', '队列名称')}
              value={name}
              maxLength={64}
              disabled={busy}
              onChange={(event) => setName(event.target.value)}
            />
            <Checkbox
              label={t('Schedule downloads', '按计划下载')}
              checked={scheduled}
              disabled={busy}
              onChange={setScheduled}
            />
            {scheduled && (
              <>
                <div className="task-queue-times">
                  <Input
                    type="time"
                    label={t('Start', '开始时间')}
                    value={start}
                    disabled={busy}
                    onChange={(event) => setStart(event.target.value)}
                  />
                  <Input
                    type="time"
                    label={t('Stop', '停止时间')}
                    value={stop}
                    disabled={busy}
                    onChange={(event) => setStop(event.target.value)}
                  />
                </div>
                <div className="task-queue-days" role="group" aria-label={t('Start days', '开始日期')}>
                  {Array.from({ length: 7 }, (_, index) => {
                    const bit = 1 << index
                    const label = weekdayLabel.format(new Date(Date.UTC(2024, 0, 1 + index)))
                    return (
                      <Checkbox
                        key={index}
                        label={label}
                        disabled={busy}
                        checked={Boolean(weekdays & bit)}
                        onChange={(enabled) => setWeekdays((current) => (enabled ? current | bit : current & ~bit))}
                      />
                    )
                  })}
                </div>
                {start && stop && start > stop && (
                  <p className="task-queue-note">{t('Stops the next day.', '次日停止。')}</p>
                )}
              </>
            )}
          </>
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
      </div>
    </Dialog>
  )
}
