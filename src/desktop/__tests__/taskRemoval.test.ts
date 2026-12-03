import { describe, expect, it } from 'vitest'
import { hydrateAppConfig } from '@shared/utils/configHydration'
import { taskRemovalBehavior, withTaskRemovalBehavior } from '../taskRemoval'

describe('task removal settings', () => {
  const saved = hydrateAppConfig({ rpcSecret: 'rpc-test', extensionApiSecret: 'extension-test' }).config

  it.each(['trash', 'permanent'] as const)('maps the existing %s file mode and saves it with one selection', (mode) => {
    const old = {
      ...saved,
      noConfirmBeforeDeleteTask: true,
      deleteFilesWhenSkipConfirm: true,
      fileDeletionMode: mode,
    }
    expect(taskRemovalBehavior(old)).toBe(mode)
    const updated = withTaskRemovalBehavior(saved, mode, saved)
    expect(updated).toEqual(old)
  })

  it('does not keep an unsaved file deletion mode after returning to confirmation or record-only removal', () => {
    const draft = withTaskRemovalBehavior(saved, 'permanent', saved)
    const confirmed = withTaskRemovalBehavior(draft, 'confirm', saved)
    expect(confirmed).toEqual(saved)
    const records = withTaskRemovalBehavior(draft, 'record', saved)
    expect(taskRemovalBehavior(records)).toBe('record')
    expect(records.fileDeletionMode).toBe(saved.fileDeletionMode)
  })
})
