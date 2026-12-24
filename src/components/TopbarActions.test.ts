import { useTelemetry } from '@comfyorg/telemetry'
import type { AgentConsentTrigger } from '@comfyorg/telemetry/types'
import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, defineComponent, h, nextTick } from 'vue'
import { createI18n } from 'vue-i18n'

import enMessages from '@/locales/en/main.json' with { type: 'json' }
import { useCurrentUser } from '@/platform/auth/composables/useCurrentUser'
import { useExtensionStore } from '@/platform/extensions/stores/extensionStore'
import { useRemoteConfigStore } from '@/platform/remoteConfig/remoteConfigStore'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { api } from '@/scripts/api'
import { ChangeTracker } from '@/scripts/changeTracker'
import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'

import TopbarActions from './TopbarActions.vue'

vi.mock(import('firebase/auth'))
vi.mock(import('@comfyorg/telemetry'))

const distribution = vi.hoisted(() => ({
  isCloud: false,
  isDesktop: false,
  isNightly: false,
}))

vi.mock(import('@/platform/distribution/types'), () => ({
  get isCloud() {
    return distribution.isCloud
  },
  get isDesktop() {
    return distribution.isDesktop
  },
  get isNightly() {
    return distribution.isNightly
  },
}))

vi.mock(import('@/platform/auth/composables/useCurrentUser'))

const openFeedbackDialog = vi.hoisted(() => vi.fn())
vi.mock(import('@/platform/support/feedbackDialog'), () => ({
  openFeedbackDialog,
}))

vi.mock(import('@/platform/workflow/management/services/workflowService'))

const consentChecking = await vi.hoisted(async () =>
  (await import('vue')).ref(false),
)

const withConsent = vi.hoisted(() =>
  vi.fn<
    (trigger: AgentConsentTrigger, onAccept: () => void) => Promise<void>
  >(),
)
const telemetry = {
  trackAgentEntryButtonClicked: vi.fn(),
  trackAgentPanelOpened: vi.fn(),
  trackAgentPanelClosed: vi.fn(),
}
vi.mock(
  import('@/workbench/extensions/agent/composables/agent/useAgentConsent'),
  () => ({
    useAgentConsent: () => ({
      accepted: computed(() => useAgentPanelStore().consentAccepted),
      isChecking: computed(() => consentChecking.value),
      withConsent,
      resumeAcceptAfterReload: vi.fn(),
    }),
  }),
)

vi.mock(import('@/platform/account/components/CurrentUserButton.vue'), () => ({
  default: defineComponent({
    name: 'CurrentUserButtonStub',
    render: () => h('div', { 'data-testid': 'current-user-button' }),
  }),
}))

vi.mock(import('@/platform/auth/components/LoginButton.vue'), () => ({
  default: defineComponent({
    name: 'LoginButtonStub',
    render: () => h('div', { 'data-testid': 'login-button' }),
  }),
}))

function renderComponent(errorHandler?: (error: unknown) => void) {
  const user = userEvent.setup()
  const i18n = createI18n({
    legacy: false,
    locale: 'en',
    messages: { en: enMessages },
  })

  const result = render(TopbarActions, {
    global: {
      config: { errorHandler },
      plugins: [i18n],
    },
  })

  return { user, ...result }
}

beforeEach(() => {
  useWorkflowStore().provideChangeTracker(ChangeTracker)
  delete window.__comfyDesktop2
  vi.mocked(useTelemetry).mockReturnValue(fromPartial(telemetry))
  consentChecking.value = false
  distribution.isCloud = false
  distribution.isDesktop = false
  distribution.isNightly = false
  useSettingStore().$patch({
    settingValues: { 'Comfy.UI.TabBarLayout': 'Default' },
  })
  useAgentPanelStore().isOpen = false
  useAgentPanelStore().consentAccepted = false
  withConsent.mockImplementation(async (_trigger, onAccept) => {
    useAgentPanelStore().consentAccepted = true
    onAccept()
  })
})

describe('TopbarActions feedback button', () => {
  it('opens the feedback dialog tagged with topbar source when clicked', async () => {
    distribution.isCloud = true
    const { user } = renderComponent()

    await user.click(screen.getByRole('button', { name: 'Feedback' }))

    expect(openFeedbackDialog).toHaveBeenCalledWith('topbar')
  })

  it('renders the feedback button on Nightly', () => {
    distribution.isNightly = true
    renderComponent()

    expect(screen.getByRole('button', { name: 'Feedback' })).toBeInTheDocument()
  })

  it('does not render the feedback button on non-Cloud/non-Nightly builds', () => {
    renderComponent()
    expect(
      screen.queryByRole('button', { name: 'Feedback' }),
    ).not.toBeInTheDocument()
  })

  it('does not render the feedback button when the legacy tab bar is active', () => {
    distribution.isCloud = true
    useSettingStore().settingValues['Comfy.UI.TabBarLayout'] = 'Legacy'
    renderComponent()
    expect(
      screen.queryByRole('button', { name: 'Feedback' }),
    ).not.toBeInTheDocument()
  })
})

describe('TopbarActions profile button', () => {
  beforeEach(() => {
    useCurrentUser().isLoggedIn = computed(() => true)
    api.serverFeatureFlagsSettled.value = true
  })

  function setBillingNewUx(enabled: boolean) {
    const remoteConfigStore = useRemoteConfigStore()
    remoteConfigStore.acceptConfig(
      { ...remoteConfigStore.config, billing_new_ux_enabled: enabled },
      false,
    )
  }

  it('keeps the profile button in the top bar while billing_new_ux_enabled is off', () => {
    setBillingNewUx(false)
    renderComponent()

    expect(screen.getByTestId('current-user-button')).toBeInTheDocument()
    expect(screen.queryByTestId('login-button')).not.toBeInTheDocument()
  })

  it('moves the profile button out of the top bar while billing_new_ux_enabled is on', () => {
    setBillingNewUx(true)
    renderComponent()

    expect(screen.queryByTestId('current-user-button')).not.toBeInTheDocument()
    expect(screen.queryByTestId('login-button')).not.toBeInTheDocument()
  })

  it('keeps the profile button in the top bar in builder mode, where the sidebar is hidden', async () => {
    setBillingNewUx(true)
    const workflowStore = useWorkflowStore()
    const workflow = await workflowStore
      .createTemporary('Builder workflow.json')
      .load()
    workflow.activeMode = 'builder:inputs'
    workflowStore.activeWorkflow = workflow
    renderComponent()

    expect(screen.getByTestId('current-user-button')).toBeInTheDocument()
  })

  it('keeps the login button in the top bar when signed out with billing_new_ux_enabled off', () => {
    setBillingNewUx(false)
    useCurrentUser().isLoggedIn = computed(() => false)
    renderComponent()

    expect(screen.getByTestId('login-button')).toBeInTheDocument()
  })

  it('hides the login button until server feature flags settle', async () => {
    setBillingNewUx(false)
    useCurrentUser().isLoggedIn = computed(() => false)
    api.serverFeatureFlagsSettled.value = false
    renderComponent()

    expect(screen.queryByTestId('login-button')).not.toBeInTheDocument()

    api.serverFeatureFlagsSettled.value = true
    await nextTick()

    expect(screen.getByTestId('login-button')).toBeInTheDocument()
  })

  it('moves the login button out of the top bar when signed out with billing_new_ux_enabled on', () => {
    setBillingNewUx(true)
    useCurrentUser().isLoggedIn = computed(() => false)
    renderComponent()

    expect(screen.queryByTestId('login-button')).not.toBeInTheDocument()
  })

  it('keeps the login button in the top bar in builder mode, where the sidebar is hidden', async () => {
    setBillingNewUx(true)
    useCurrentUser().isLoggedIn = computed(() => false)
    const workflowStore = useWorkflowStore()
    const workflow = await workflowStore
      .createTemporary('Builder workflow.json')
      .load()
    workflow.activeMode = 'builder:inputs'
    workflowStore.activeWorkflow = workflow
    renderComponent()

    expect(screen.getByTestId('login-button')).toBeInTheDocument()
  })
})

describe('TopbarActions agent entry button', () => {
  beforeEach(() => {
    distribution.isCloud = true
    useAgentPanelStore().enabled = true
    api.serverFeatureFlagsSettled.value = false
    api.serverFeatureFlags.value = {}
  })

  it('does not render the entry button in the legacy tab bar even with the flag on', () => {
    useSettingStore().settingValues['Comfy.UI.TabBarLayout'] = 'Legacy'
    renderComponent()

    expect(
      screen.queryByRole('button', { name: enMessages.agent.entryButton }),
    ).toBeNull()
  })

  it('does not render the entry button while the feature flag is off', () => {
    useAgentPanelStore().enabled = false
    renderComponent()

    expect(
      screen.queryByRole('button', { name: enMessages.agent.entryButton }),
    ).toBeNull()
  })

  // The separator divides the button off from the avatar, so it must leave
  // with it rather than trailing the icon group.
  it('takes the separator away with the button when the flag is off', () => {
    useAgentPanelStore().enabled = false
    renderComponent()

    expect(
      screen.queryByTestId('agent-entry-separator'),
    ).not.toBeInTheDocument()
  })

  it('divides the button from the avatar while the flag is on', () => {
    renderComponent()

    expect(screen.getByTestId('agent-entry-separator')).toBeInTheDocument()
  })

  it("shows ComfyUI's agent starting, then failed with its reason, inert until ready", async () => {
    const store = useAgentPanelStore()
    store.enabled = false
    api.serverFeatureFlags.value = {
      agent: { state: 'starting', reason: null },
    }
    const { user } = renderComponent()

    const starting = screen.getByRole('button', {
      name: enMessages.agent.entryStarting,
    })
    expect(starting).toHaveAttribute('aria-disabled', 'true')
    expect(starting).not.toHaveAttribute('title')
    await user.click(starting)
    expect(withConsent).not.toHaveBeenCalled()

    api.serverFeatureFlags.value = {
      agent: { state: 'failed', reason: 'not_found' },
    }
    await nextTick()
    const failed = screen.getByRole('button', {
      name: enMessages.agent.entryFailed,
    })
    expect(failed).toHaveAttribute('aria-disabled', 'true')
    await user.click(failed)
    expect(withConsent).not.toHaveBeenCalled()
    expect(failed).toHaveAttribute(
      'title',
      'ComfyUI could not start the agent: not_found',
    )

    api.serverFeatureFlags.value = {
      agent: { state: 'starting', reason: 'crashed' },
    }
    await nextTick()
    expect(
      screen.getByRole('button', { name: enMessages.agent.entryStarting }),
    ).toHaveAttribute('title', 'ComfyUI is starting the agent: crashed')

    api.serverFeatureFlags.value = {
      agent: { state: 'ready', reason: null },
    }
    store.enabled = true
    await nextTick()
    const ready = screen.getByRole('button', {
      name: enMessages.agent.entryButton,
    })
    expect(ready).not.toHaveAttribute('aria-disabled')
    await user.click(ready)
    expect(withConsent).toHaveBeenCalledOnce()
  })

  it('hides the entry button when the agent is ready but the panel extension is off', () => {
    useAgentPanelStore().enabled = false
    api.serverFeatureFlags.value = {
      agent: { state: 'ready', reason: null },
    }
    renderComponent()

    expect(
      screen.queryByRole('button', { name: enMessages.agent.entryButton }),
    ).toBeNull()
  })

  // Two entry controls once shipped side by side after a merge, which broke
  // every role-based lookup of the button in the Playwright suite.
  it('renders exactly one agent entry control', () => {
    renderComponent()

    expect(
      screen.getAllByRole('button', { name: enMessages.agent.entryButton }),
    ).toHaveLength(1)
  })

  it('waits for consent and marks the entry button pressed once the panel is visible', async () => {
    const { user } = renderComponent()

    const button = screen.getByRole('button', {
      name: enMessages.agent.entryButton,
    })

    await user.click(button)

    expect(withConsent).toHaveBeenCalledOnce()
    expect(withConsent.mock.calls[0][0]).toBe('button_click')
    expect(useAgentPanelStore().isVisible).toBe(true)
    expect(button).toHaveAttribute('aria-pressed', 'true')
  })

  it.for([
    { host: 'the legacy Desktop build', desktop: true, bridge: undefined },
    {
      host: 'a local Desktop 2 window',
      desktop: false,
      bridge: { isRemote: () => false },
    },
    {
      host: 'a browser tab on a local Core',
      desktop: false,
      bridge: undefined,
    },
    {
      host: 'a remote Desktop 2 view',
      desktop: false,
      bridge: { isRemote: () => true },
    },
  ])(
    'asks for consent from the entry button in $host',
    async ({ desktop, bridge }) => {
      distribution.isCloud = false
      distribution.isDesktop = desktop
      window.__comfyDesktop2 = bridge
      const { user } = renderComponent()

      await user.click(
        screen.getByRole('button', { name: enMessages.agent.entryButton }),
      )

      expect(withConsent).toHaveBeenCalledOnce()
    },
  )

  it('closes the visible panel when the entry button is clicked again', async () => {
    useAgentPanelStore().consentAccepted = true
    useAgentPanelStore().open()
    const { user } = renderComponent()

    await user.click(
      screen.getByRole('button', { name: enMessages.agent.entryButton }),
    )

    expect(useAgentPanelStore().isVisible).toBe(false)
    expect(
      screen.getByRole('button', { name: enMessages.agent.entryButton }),
    ).toHaveAttribute('aria-pressed', 'false')
  })

  it('does not activate or report an opening when the flag turns off during consent', async () => {
    const store = useAgentPanelStore()
    let finishConsent!: () => void
    withConsent.mockImplementationOnce(
      (_trigger, onAccept) =>
        new Promise<void>((resolve) => {
          finishConsent = () => {
            store.consentAccepted = true
            onAccept()
            resolve()
          }
        }),
    )
    const { user } = renderComponent()
    await user.click(
      screen.getByRole('button', { name: enMessages.agent.entryButton }),
    )
    expect(withConsent).toHaveBeenCalledOnce()

    store.enabled = false
    await nextTick()
    finishConsent()
    await nextTick()

    expect(store.isOpen).toBe(false)
    expect(store.isVisible).toBe(false)
    expect(telemetry.trackAgentEntryButtonClicked).not.toHaveBeenCalled()
    expect(telemetry.trackAgentPanelOpened).not.toHaveBeenCalled()

    store.enabled = true
    await nextTick()
    expect(
      screen.getByRole('button', { name: enMessages.agent.entryButton }),
    ).toBeEnabled()
  })

  it('ignores repeated opens while consent is pending and retries after it settles', async () => {
    let resolveConsent!: () => void
    withConsent.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveConsent = resolve
        }),
    )
    const { user } = renderComponent()
    const button = screen.getByRole('button', {
      name: enMessages.agent.entryButton,
    })

    await user.click(button)
    await user.click(button)

    expect(withConsent).toHaveBeenCalledOnce()
    expect(useAgentPanelStore().isVisible).toBe(false)

    resolveConsent()
    await nextTick()
    await user.click(button)

    expect(withConsent).toHaveBeenCalledTimes(2)
    expect(useAgentPanelStore().isVisible).toBe(true)
  })

  it('keeps a restored-open preference when consent is dismissed', async () => {
    const store = useAgentPanelStore()
    store.isOpen = true
    store.holdRestoredOpen()
    withConsent.mockResolvedValueOnce()
    const { user } = renderComponent()

    await user.click(
      screen.getByRole('button', { name: enMessages.agent.entryButton }),
    )

    expect(store.isOpen).toBe(true)
    expect(store.isVisible).toBe(false)
  })

  it('hides the restored panel entry while consent is checked, then shows it pressed', async () => {
    useAgentPanelStore().isOpen = true
    consentChecking.value = true
    renderComponent()
    expect(
      screen.queryByRole('button', { name: enMessages.agent.entryButton }),
    ).not.toBeInTheDocument()

    useAgentPanelStore().consentAccepted = true
    consentChecking.value = false
    await nextTick()
    expect(
      screen.getByRole('button', { name: enMessages.agent.entryButton }),
    ).toHaveAttribute('aria-pressed', 'true')
  })

  it('offers the entry after the restored consent check finishes without acceptance', async () => {
    useAgentPanelStore().isOpen = true
    consentChecking.value = true
    renderComponent()
    expect(
      screen.queryByRole('button', { name: enMessages.agent.entryButton }),
    ).not.toBeInTheDocument()

    consentChecking.value = false
    await nextTick()
    expect(
      screen.getByRole('button', { name: enMessages.agent.entryButton }),
    ).toBeInTheDocument()
  })

  it('closes a restored pre-consent panel from the entry button', async () => {
    useAgentPanelStore().open()
    withConsent.mockImplementationOnce(async (_trigger, onAccept) => {
      expect(useAgentPanelStore().isOpen).toBe(false)
      useAgentPanelStore().consentAccepted = true
      onAccept()
    })
    const { user } = renderComponent()

    await user.click(
      screen.getByRole('button', { name: enMessages.agent.entryButton }),
    )

    expect(withConsent).not.toHaveBeenCalled()
    expect(useAgentPanelStore().isVisible).toBe(false)
  })

  it('exposes the gate-settled signal on the actions container once the gate settles', async () => {
    renderComponent()

    const actions = screen.getByTestId('integrated-tab-bar-actions')
    expect(actions).not.toHaveAttribute('data-agent-gate-settled')

    useAgentPanelStore().gateSettled = true
    await nextTick()

    expect(actions).toHaveAttribute('data-agent-gate-settled', 'true')
  })

  it('exposes the flags-settled signal without gating the entry button on it', async () => {
    renderComponent()

    const actions = screen.getByTestId('integrated-tab-bar-actions')
    expect(actions).not.toHaveAttribute('data-agent-flags-settled')
    expect(
      screen.getAllByRole('button', { name: enMessages.agent.entryButton }),
    ).toHaveLength(1)

    api.serverFeatureFlagsSettled.value = true
    await nextTick()

    expect(actions).toHaveAttribute('data-agent-flags-settled', 'true')
    expect(
      screen.getAllByRole('button', { name: enMessages.agent.entryButton }),
    ).toHaveLength(1)

    api.serverFeatureFlagsSettled.value = false
    await nextTick()

    expect(actions).not.toHaveAttribute('data-agent-flags-settled')
    expect(
      screen.getAllByRole('button', { name: enMessages.agent.entryButton }),
    ).toHaveLength(1)
  })
})

describe('TopbarActions environment badge separator', () => {
  // Production serves no environment badge, and a separator with nothing on
  // its left reads as a stray line against the tab strip.
  it('omits the separator when no badge is present', () => {
    renderComponent()

    expect(
      screen.queryByTestId('environment-badge-separator'),
    ).not.toBeInTheDocument()
  })

  it('divides the badge from the icon buttons once a badge appears', async () => {
    renderComponent()

    useExtensionStore().registerExtension({
      name: 'Test.Environment.Badge',
      topbarBadges: [{ text: 'Staging Environment', variant: 'warning' }],
    })
    await nextTick()

    expect(
      screen.getByTestId('environment-badge-separator'),
    ).toBeInTheDocument()
  })
})
