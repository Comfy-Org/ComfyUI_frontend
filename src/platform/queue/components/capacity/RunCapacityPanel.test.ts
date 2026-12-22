import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { reactive } from 'vue'

import { i18n } from '@/i18n'
import type { WorkspaceIdentityAccess } from '@/platform/workspace/ports/workspaceIdentity'

import type { RunCapacity } from './runCapacity'
import RunCapacityPanel from './RunCapacityPanel.vue'

const workspace = reactive({ activeWorkspaceId: 'mine' })
vi.mock(import('@/platform/workspace/ports/workspaceIdentity'), () => ({
  useWorkspaceIdentity: () => fromPartial<WorkspaceIdentityAccess>(workspace),
}))

const showSubscriptionDialog = vi.hoisted(() => vi.fn<() => void>())
vi.mock(
  import('@/platform/billing/composables/useSubscriptionPaywall'),
  () => ({
    useSubscriptionPaywall: () => ({ showSubscriptionDialog }),
  }),
)

const creator: RunCapacity = {
  limit: 3,
  running: 3,
  waiting: 2,
  scope: 'plan',
  offer: { kind: 'upgrade', planName: 'Pro', limit: 5 },
}
const pro: RunCapacity = {
  ...creator,
  limit: 5,
  running: 5,
  waiting: 0,
  offer: { kind: 'none' },
}

function renderPanel(props: { noteOnly?: boolean } = {}) {
  const user = userEvent.setup()
  const view = render(RunCapacityPanel, {
    props: { capacity: creator, queued: 4, ...props },
    global: { plugins: [i18n] },
  })
  return { user, ...view }
}

describe('RunCapacityPanel', () => {
  beforeEach(() => {
    sessionStorage.clear()
    localStorage.clear()
    workspace.activeWorkspaceId = 'mine'
    i18n.global.locale.value = 'en'
  })

  it('counts every queued run in the meter', () => {
    renderPanel()

    expect(screen.getByText('· 4 waiting')).toBeInTheDocument()
  })

  it('leaves the meter out when only the note is asked for', () => {
    renderPanel({ noteOnly: true })

    expect(screen.queryByRole('meter')).toBeNull()
    expect(screen.getByRole('status')).toBeInTheDocument()
  })

  it('hides the note after Close and keeps the meter', async () => {
    const { user } = renderPanel()

    await user.click(screen.getByRole('button', { name: 'Close' }))

    expect(screen.queryByRole('status')).toBeNull()
    expect(screen.getByRole('meter')).toBeInTheDocument()
  })

  it('comes back once in a later session, then stays away', async () => {
    async function closeInNewSession() {
      sessionStorage.clear()
      const { user, unmount } = renderPanel()
      await user.click(screen.getByRole('button', { name: 'Close' }))
      unmount()
    }
    await closeInNewSession()
    await closeInNewSession()
    sessionStorage.clear()
    renderPanel()

    expect(screen.queryByRole('status')).toBeNull()
  })

  it('confirms the new limit once after an upgrade', async () => {
    const { user, rerender } = renderPanel()

    await user.click(screen.getByRole('button', { name: 'Upgrade' }))
    expect(showSubscriptionDialog).toHaveBeenCalledOnce()
    await rerender({ capacity: pro, queued: 0 })

    expect(screen.getByText('You can now run 5 at once')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('stays quiet in another workspace with a higher limit', async () => {
    const { user, rerender } = renderPanel()

    await user.click(screen.getByRole('button', { name: 'Upgrade' }))
    workspace.activeWorkspaceId = 'studio'
    await rerender({ capacity: pro, queued: 0 })

    expect(screen.queryByRole('status')).toBeNull()
  })

  it('stays quiet when the limit grows without an upgrade from here', async () => {
    const { rerender } = renderPanel()

    await rerender({ capacity: pro, queued: 0 })

    expect(screen.queryByRole('status')).toBeNull()
  })
})
