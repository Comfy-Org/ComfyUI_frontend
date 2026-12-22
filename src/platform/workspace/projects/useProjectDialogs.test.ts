import { describe, expect, it, vi } from 'vitest'

import { PROJECT_CREATE_BLOCKED_DIALOG_KEY } from '@/platform/workspace/projects/projectDialogKeys'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import { trackCreateBlockedShown } from '@/platform/workspace/projects/projectsTelemetry'
import { useProjectDialogs } from '@/platform/workspace/projects/useProjectDialogs'
import { useDialogStore } from '@/stores/dialogStore'

vi.mock(import('@/platform/workspace/projects/projectsTelemetry'))

function setQuota(quota: ReturnType<typeof useProjectsStore>['quota']) {
  const store = useProjectsStore()
  store.available = true
  store.quota = quota
}

describe('useProjectDialogs.showCreateProjectDialog', () => {
  it.for(['limit_reached', 'frozen'] as const)(
    'records the blocked dialog when create is %s',
    (reason) => {
      setQuota({
        active: 25,
        max_active: 25,
        can_create: false,
        denied_reasons: { can_create: reason },
      })

      useProjectDialogs().showCreateProjectDialog()

      expect(trackCreateBlockedShown).toHaveBeenCalledWith(reason)
      expect(
        useDialogStore().dialogStack.some(
          (d) => d.key === PROJECT_CREATE_BLOCKED_DIALOG_KEY,
        ),
      ).toBe(true)
    },
  )

  it('records nothing when create is allowed', () => {
    setQuota({ active: 1, max_active: 25, can_create: true })

    useProjectDialogs().showCreateProjectDialog()

    expect(trackCreateBlockedShown).not.toHaveBeenCalled()
  })
})
