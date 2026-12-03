import type { AppConfig } from '@shared/types'

export const taskRemovalActions = ['record', 'trash', 'permanent'] as const
export type TaskRemovalAction = (typeof taskRemovalActions)[number]
export const taskRemovalBehaviors = ['confirm', ...taskRemovalActions] as const

export function isTaskRemovalAction(value: string): value is TaskRemovalAction {
  return taskRemovalActions.some((action) => action === value)
}

export function taskRemovalBehavior(
  config: Pick<AppConfig, 'noConfirmBeforeDeleteTask' | 'deleteFilesWhenSkipConfirm' | 'fileDeletionMode'>,
): (typeof taskRemovalBehaviors)[number] {
  if (!config.noConfirmBeforeDeleteTask) return 'confirm'
  return config.deleteFilesWhenSkipConfirm ? config.fileDeletionMode : 'record'
}

export function withTaskRemovalBehavior(config: AppConfig, value: unknown, saved: AppConfig): AppConfig {
  switch (value) {
    case 'confirm':
    case 'record':
      return {
        ...config,
        noConfirmBeforeDeleteTask: value === 'record',
        deleteFilesWhenSkipConfirm: value === 'confirm' && saved.deleteFilesWhenSkipConfirm,
        fileDeletionMode: saved.fileDeletionMode,
      }
    case 'trash':
    case 'permanent':
      return {
        ...config,
        noConfirmBeforeDeleteTask: true,
        deleteFilesWhenSkipConfirm: true,
        fileDeletionMode: value,
      }
    default:
      return config
  }
}
