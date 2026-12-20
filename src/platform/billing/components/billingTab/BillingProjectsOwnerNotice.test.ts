import { useTelemetry } from '@comfyorg/telemetry'
import { render, screen } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { computed, nextTick, ref } from 'vue'
import { createI18n } from 'vue-i18n'

import enMessages from '@/locales/en/main.json'
import { useAuthStore } from '@/platform/auth/stores/authStore'
import { projectsOwnerNoticeDismissedKey } from '@/platform/billing/composables/projectsOwnerNoticeDismissal'
import { useBillingCapabilities } from '@/platform/billing/composables/useBillingCapabilities'
import { receiveServerFact } from '@/platform/serverFacts/serverFact'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'

import BillingProjectsOwnerNotice from './BillingProjectsOwnerNotice.vue'

vi.mock(import('@comfyorg/telemetry'))
vi.mock(import('firebase/auth'))
vi.mock(import('@/platform/billing/composables/useBillingCapabilities'))

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en: enMessages },
  missingWarn: false,
  fallbackWarn: false,
})

function mountNotice({
  canView: initialCanView = false,
  dismissed = false,
}: { canView?: boolean; dismissed?: boolean } = {}) {
  localStorage.clear()
  if (dismissed) {
    localStorage.setItem(
      projectsOwnerNoticeDismissedKey('ws-team', undefined),
      'true',
    )
  }
  const canView = ref(initialCanView)
  useProjectsStore().available = false
  useAuthStore()
  Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'ws-team' })
  Object.assign(useBillingCapabilities(), {
    canViewProjectsOwnerNotice: computed(() =>
      receiveServerFact('can_view_projects_owner_notice', canView.value),
    ),
  })
  render(BillingProjectsOwnerNotice, {
    global: { plugins: [i18n] },
  })
  return { canView }
}

describe('BillingProjectsOwnerNotice telemetry', () => {
  it('fires projects:owner_notice_viewed once when the notice becomes visible', async () => {
    const user = userEvent.setup()
    const { canView } = mountNotice()
    expect(useTelemetry()!.trackProjectsEvent).not.toHaveBeenCalled()

    canView.value = true
    await nextTick()

    expect(
      screen.getByTestId('billing-projects-owner-notice'),
    ).toBeInTheDocument()
    expect(useTelemetry()!.trackProjectsEvent).toHaveBeenCalledExactlyOnceWith({
      name: 'projects:owner_notice_viewed',
    })

    await user.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(
      screen.queryByTestId('billing-projects-owner-notice'),
    ).not.toBeInTheDocument()
    expect(useTelemetry()!.trackProjectsEvent).toHaveBeenCalledTimes(1)
  })

  it('does not fire when canViewProjectsOwnerNotice is false', () => {
    mountNotice({ canView: false })

    expect(
      screen.queryByTestId('billing-projects-owner-notice'),
    ).not.toBeInTheDocument()
    expect(useTelemetry()!.trackProjectsEvent).not.toHaveBeenCalled()
  })

  it('does not fire when the notice was already dismissed', () => {
    mountNotice({ canView: true, dismissed: true })

    expect(
      screen.queryByTestId('billing-projects-owner-notice'),
    ).not.toBeInTheDocument()
    expect(useTelemetry()!.trackProjectsEvent).not.toHaveBeenCalled()
  })

  it('fires projects:owner_notice_viewed at most once per mount when visibility toggles', async () => {
    const { canView } = mountNotice({ canView: true })
    expect(useTelemetry()!.trackProjectsEvent).toHaveBeenCalledTimes(1)

    canView.value = false
    await nextTick()
    canView.value = true
    await nextTick()

    expect(useTelemetry()!.trackProjectsEvent).toHaveBeenCalledTimes(1)
  })
})
