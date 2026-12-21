import { describe, expect, it, vi } from 'vitest'
import { defineComponent } from 'vue'

import { useSubscriptionDialog } from '@/platform/billing/subscription/composables/useSubscriptionDialog'
import {
  PROJECT_CREATE_BLOCKED_DIALOG_KEY,
  PROJECT_FORM_DIALOG_KEY,
} from '@/platform/workspace/projects/projectDialogKeys'
import { trackUpgradeClicked } from '@/platform/workspace/projects/projectsTelemetry'
import { useProjectUpgrade } from '@/platform/workspace/projects/useProjectUpgrade'
import { useDialogStore } from '@/stores/dialogStore'

vi.mock(
  import('@/platform/billing/subscription/composables/useSubscriptionDialog'),
)
vi.mock(import('@/platform/workspace/projects/projectsTelemetry'))

const Content = defineComponent({ template: '<div />' })

function showProjectDialog(key: string) {
  useDialogStore().showDialog({ key, component: Content })
  return useDialogStore().dialogStack.find((d) => d.key === key)
}

function pendingPlans() {
  let resolve: (opened: boolean) => void = () => {}
  vi.mocked(useSubscriptionDialog().showPricingTable).mockReturnValueOnce(
    new Promise<boolean>((done) => {
      resolve = done
    }),
  )
  return resolve
}

describe('useProjectUpgrade', () => {
  it('closes the dialogs it started from once the plans open', async () => {
    showProjectDialog(PROJECT_FORM_DIALOG_KEY)
    showProjectDialog(PROJECT_CREATE_BLOCKED_DIALOG_KEY)

    await useProjectUpgrade().openPlans('blocked_dialog')

    expect(useDialogStore().dialogStack).toEqual([])
  })

  it('leaves a dialog opened meanwhile under the same key', async () => {
    const original = showProjectDialog(PROJECT_FORM_DIALOG_KEY)
    const opened = pendingPlans()
    const upgrade = useProjectUpgrade().openPlans('blocked_dialog')

    useDialogStore().closeDialog({ key: PROJECT_FORM_DIALOG_KEY })
    const replacement = showProjectDialog(PROJECT_FORM_DIALOG_KEY)
    opened(true)
    await upgrade

    expect(replacement).not.toBe(original)
    expect(useDialogStore().dialogStack).toEqual([replacement])
  })

  it('keeps the dialogs when the plans do not open', async () => {
    showProjectDialog(PROJECT_FORM_DIALOG_KEY)
    vi.mocked(useSubscriptionDialog().showPricingTable).mockResolvedValueOnce(
      false,
    )

    await useProjectUpgrade().openPlans('blocked_dialog')

    expect(useDialogStore().dialogStack).toHaveLength(1)
  })

  it('records which surface asked for the plans and whether they opened', async () => {
    vi.mocked(useSubscriptionDialog().showPricingTable)
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false)

    await useProjectUpgrade().openPlans('limit_notice')
    await useProjectUpgrade().openPlans('frozen_notice')

    expect(vi.mocked(trackUpgradeClicked).mock.calls).toEqual([
      ['limit_notice', 'opened'],
      ['frozen_notice', 'unavailable'],
    ])
  })
})
