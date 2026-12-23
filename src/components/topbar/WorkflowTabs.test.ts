import { useTelemetry } from '@comfyorg/telemetry'
import type { AgentConsentTrigger } from '@comfyorg/telemetry/types'
import userEvent from '@testing-library/user-event'
import { render, screen, waitFor } from '@testing-library/vue'
import { fromPartial } from '@total-typescript/shoehorn'
import { TabsTrigger } from 'reka-ui'
import { assert, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Mock } from 'vitest'
import type { PropType } from 'vue'
import { computed, defineComponent, h, nextTick } from 'vue'
import { createI18n } from 'vue-i18n'

import enMessages from '@/locales/en/main.json' with { type: 'json' }
import { useCurrentUser } from '@/platform/auth/composables/useCurrentUser'
import { useExtensionStore } from '@/platform/extensions/stores/extensionStore'
import { useRemoteConfigStore } from '@/platform/remoteConfig/remoteConfigStore'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useWorkflowService } from '@/platform/workflow/core/services/workflowService'
import type { LoadedComfyWorkflow } from '@/platform/workflow/management/stores/workflowStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { api } from '@/scripts/api'
import { ChangeTracker } from '@/scripts/changeTracker'
import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'

import WorkflowTabs from './WorkflowTabs.vue'

vi.mock(import('firebase/auth'))
vi.mock(import('@comfyorg/telemetry'))

const distribution = vi.hoisted(() => ({
  isCloud: false,
  isDesktop: false,
  isNightly: false,
}))

const overflowObservers = vi.hoisted<
  Array<{
    isOverflowing: { value: boolean }
    checkOverflow: Mock<() => void>
  }>
>(() => [])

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

vi.mock(import('@/composables/useWorkflowStatusDismissal'), () => ({
  useWorkflowStatusDismissal: vi.fn(),
}))

vi.mock(import('@/composables/element/useOverflowObserver'), async () => {
  const { readonly, ref } = await import('vue')
  return {
    useOverflowObserver: () => {
      const isOverflowing = ref(false)
      const checkOverflow: Mock<() => void> = vi.fn()
      overflowObservers.push({ isOverflowing, checkOverflow })
      return {
        isOverflowing: readonly(isOverflowing),
        disposed: readonly(ref(false)),
        checkOverflow,
        dispose: vi.fn(),
      }
    },
  }
})

vi.mock(import('@/platform/workflow/core/services/workflowService'))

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

vi.mock(import('./WorkflowOverflowMenu.vue'), () => ({
  default: defineComponent({
    name: 'WorkflowOverflowMenuStub',
    render: () => h('div', { 'data-testid': 'workflow-overflow-menu' }),
  }),
}))

vi.mock(import('./WorkflowTab.vue'), () => ({
  default: defineComponent({
    name: 'WorkflowTabStub',
    props: {
      workflowOption: {
        type: Object as PropType<{
          workflow: { path: string; filename?: string }
        }>,
        required: true,
      },
      triggerId: {
        type: String,
        default: undefined,
      },
    },
    emits: ['closeOthers'],
    render() {
      return [
        h(
          TabsTrigger,
          { value: this.workflowOption.workflow.path, asChild: true },
          () =>
            h(
              'button',
              { id: this.triggerId, type: 'button' },
              this.workflowOption.workflow.filename,
            ),
        ),
        h(
          'button',
          { type: 'button', onClick: () => this.$emit('closeOthers') },
          `Close tabs other than ${this.workflowOption.workflow.filename}`,
        ),
      ]
    },
  }),
}))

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

  const result = render(WorkflowTabs, {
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
  overflowObservers.length = 0
})

describe('WorkflowTabs feedback button', () => {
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

describe('WorkflowTabs profile button', () => {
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
    assert(workflow)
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
    assert(workflow)
    workflow.activeMode = 'builder:inputs'
    workflowStore.activeWorkflow = workflow
    renderComponent()

    expect(screen.getByTestId('login-button')).toBeInTheDocument()
  })
})

describe('WorkflowTabs agent entry button', () => {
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

describe('WorkflowTabs environment badge separator', () => {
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

describe('WorkflowTabs selection and overflow', () => {
  let firstWorkflow: LoadedComfyWorkflow
  let secondWorkflow: LoadedComfyWorkflow

  beforeEach(async () => {
    const workflowStore = useWorkflowStore()
    const first = await workflowStore
      .createTemporary('First workflow.json')
      .load()
    const second = await workflowStore
      .createTemporary('Second workflow.json')
      .load()
    assert.exists(first)
    assert.exists(second)
    firstWorkflow = first
    secondWorkflow = second
    workflowStore.attachWorkflow(firstWorkflow, 0)
    workflowStore.attachWorkflow(secondWorkflow, 1)
    workflowStore.activeWorkflow = firstWorkflow
  })

  it('opens the selected workflow again when its tab is activated', async () => {
    const { user } = renderComponent()

    await user.click(screen.getByText('First workflow'))

    expect(useWorkflowService().openWorkflow).toHaveBeenCalledOnce()
    expect(useWorkflowService().openWorkflow).toHaveBeenCalledWith(
      firstWorkflow,
      {
        initiator: 'user',
      },
    )
    expect(screen.getByRole('tab', { name: 'First workflow' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
  })

  it('opens another workflow once when its tab is activated', async () => {
    const { user } = renderComponent()

    await user.click(screen.getByText('Second workflow'))

    expect(useWorkflowService().openWorkflow).toHaveBeenCalledOnce()
    expect(useWorkflowService().openWorkflow).toHaveBeenCalledWith(
      secondWorkflow,
      {
        initiator: 'user',
      },
    )
  })

  it('opens another workflow when its tab is activated by keyboard', async () => {
    const { user } = renderComponent()
    const secondTab = screen.getByRole('tab', { name: 'Second workflow' })

    secondTab.focus()
    await user.keyboard('{Enter}')

    expect(useWorkflowService().openWorkflow).toHaveBeenCalledOnce()
    expect(useWorkflowService().openWorkflow).toHaveBeenCalledWith(
      secondWorkflow,
      {
        initiator: 'user',
      },
    )
  })

  it('opens the selected workflow when its tab is activated by keyboard', async () => {
    const { user } = renderComponent()
    const firstTab = screen.getByRole('tab', { name: 'First workflow' })

    firstTab.focus()
    await user.keyboard('{Enter}')

    expect(useWorkflowService().openWorkflow).toHaveBeenCalledOnce()
    expect(useWorkflowService().openWorkflow).toHaveBeenCalledWith(
      firstWorkflow,
      {
        initiator: 'user',
      },
    )
  })

  it('closes the other tabs as one user action', async () => {
    const thirdWorkflow = await useWorkflowStore()
      .createTemporary('Third workflow.json')
      .load()
    assert.exists(thirdWorkflow)
    useWorkflowStore().attachWorkflow(thirdWorkflow, 2)
    const { user } = renderComponent()

    await user.click(
      screen.getByRole('button', {
        name: 'Close tabs other than Second workflow',
      }),
    )

    expect(useWorkflowService().closeWorkflows).toHaveBeenCalledExactlyOnceWith(
      [thirdWorkflow, firstWorkflow],
      { warnIfUnsaved: true, initiator: 'user' },
    )
    expect(useWorkflowService().closeWorkflow).not.toHaveBeenCalled()
  })

  it('keeps the real workflow selected when another workflow fails to load', async () => {
    const error = new Error('load failed')
    const errorHandler = vi.fn()
    vi.mocked(useWorkflowService().openWorkflow).mockRejectedValueOnce(error)
    const { user } = renderComponent(errorHandler)

    await user.click(screen.getByText('Second workflow'))

    await vi.waitFor(() => expect(errorHandler).toHaveBeenCalled())
    expect(errorHandler.mock.calls[0][0]).toBe(error)
    expect(screen.getByRole('tab', { name: 'First workflow' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    expect(
      screen.getByRole('tab', { name: 'Second workflow' }),
    ).toHaveAttribute('aria-selected', 'false')
  })

  it('keeps the real workflow selected when another workflow is not opened', async () => {
    vi.mocked(useWorkflowService().openWorkflow).mockResolvedValueOnce(false)
    const { user } = renderComponent()
    const secondTab = screen.getByRole('tab', { name: 'Second workflow' })

    await user.click(secondTab)

    expect(screen.getByRole('tab', { name: 'First workflow' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    expect(
      screen.getByRole('tab', { name: 'Second workflow' }),
    ).toHaveAttribute('aria-selected', 'false')
    expect(secondTab).toHaveFocus()
  })

  it('stays controlled by the store when mounted before any workflow is active', async () => {
    const workflowStore = useWorkflowStore()
    workflowStore.activeWorkflow = null
    vi.mocked(useWorkflowService().openWorkflow).mockResolvedValueOnce(false)
    const { user } = renderComponent()

    workflowStore.activeWorkflow = firstWorkflow
    await nextTick()
    await user.click(screen.getByRole('tab', { name: 'Second workflow' }))

    expect(screen.getByRole('tab', { name: 'First workflow' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    expect(
      screen.getByRole('tab', { name: 'Second workflow' }),
    ).toHaveAttribute('aria-selected', 'false')
  })

  it('renders the overflow menu only while the strip overflows', async () => {
    renderComponent()
    await waitFor(() => expect(overflowObservers).toHaveLength(1))
    expect(
      screen.queryByTestId('workflow-overflow-menu'),
    ).not.toBeInTheDocument()
    const tabList = screen.getByTestId('workflow-tabs-list')
    expect(tabList).not.toHaveClass('after:w-px')

    overflowObservers[0].isOverflowing.value = true
    await nextTick()

    expect(screen.getByTestId('workflow-overflow-menu')).toBeInTheDocument()
    expect(tabList).toHaveClass('after:w-px', 'after:h-px')
  })

  it('keeps close buttons outside tablist ownership via aria-owns', async () => {
    renderComponent()
    await nextTick()

    const tabListContainer = screen.getByTestId('workflow-tabs-list')
    expect(tabListContainer).toHaveClass('workflow-tabs')
    expect(tabListContainer).not.toHaveAttribute('role')
    expect(tabListContainer).not.toHaveAttribute('aria-orientation')

    const tabs = screen.getAllByRole('tab')
    const tablist = screen.getByRole('tablist', {
      name: enMessages.g.openWorkflows,
    })
    expect(screen.getAllByRole('tablist')).toEqual([tablist])
    const tabStrip = screen.getByTestId('workflow-tab-strip')
    const newWorkflowButton = screen.getByRole('button', {
      name: enMessages.sideToolbar.newBlankWorkflow,
    })
    expect(
      tabStrip.compareDocumentPosition(tablist) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0)
    expect(
      tablist.compareDocumentPosition(newWorkflowButton) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0)
    const ownedIds = (tablist.getAttribute('aria-owns') ?? '')
      .split(/\s+/)
      .filter(Boolean)
    expect(ownedIds).toEqual(tabs.map((tab) => tab.id))
    expect(new Set(ownedIds).size).toBe(tabs.length)
    for (const [index, id] of ownedIds.entries()) {
      expect(id).toMatch(/^workflow-tab-trigger-\S+$/)
      expect(tabs[index]).toHaveAttribute('id', id)
      expect(tabs[index]).toHaveAttribute('role', 'tab')
    }
  })

  it('scrolls a newly active workflow into view', async () => {
    const scrollIntoView = vi.spyOn(HTMLElement.prototype, 'scrollIntoView')
    renderComponent()
    await waitFor(() => expect(overflowObservers).toHaveLength(1))
    await waitFor(() =>
      expect(overflowObservers[0].checkOverflow).toHaveBeenCalled(),
    )
    await nextTick()
    overflowObservers[0].checkOverflow.mockClear()
    scrollIntoView.mockClear()

    useWorkflowStore().activeWorkflow = secondWorkflow

    await waitFor(() => {
      expect(overflowObservers[0].checkOverflow).toHaveBeenCalledOnce()
      expect(scrollIntoView).toHaveBeenCalledWith({
        block: 'nearest',
        inline: 'nearest',
      })
    })
  })

  it.for([
    {
      edge: 'right',
      initialScrollLeft: 661,
      tabRect: new DOMRect(503.375, 0, 201.015625, 37),
      expectedScrollLeft: 662,
    },
    {
      edge: 'left',
      initialScrollLeft: 100,
      tabRect: new DOMRect(3.625, 0, 201.015625, 37),
      expectedScrollLeft: 99,
    },
  ])(
    'nudges scrollLeft past a subpixel $edge overhang after scrollIntoView',
    async ({ initialScrollLeft, tabRect, expectedScrollLeft }) => {
      const scrollIntoView = vi.spyOn(HTMLElement.prototype, 'scrollIntoView')
      renderComponent()
      await waitFor(() => expect(overflowObservers).toHaveLength(1))
      await waitFor(() =>
        expect(overflowObservers[0].checkOverflow).toHaveBeenCalled(),
      )
      await nextTick()

      const tabStrip = screen.getByTestId('workflow-tab-strip')
      tabStrip.scrollLeft = initialScrollLeft
      vi.spyOn(tabStrip, 'getBoundingClientRect').mockReturnValue(
        new DOMRect(4, 0, 700, 37),
      )
      const secondTab = screen.getByRole('tab', { name: 'Second workflow' })
      vi.spyOn(secondTab, 'getBoundingClientRect').mockReturnValue(tabRect)

      scrollIntoView.mockClear()
      useWorkflowStore().activeWorkflow = secondWorkflow

      await waitFor(() => expect(scrollIntoView).toHaveBeenCalled())
      expect(tabStrip.scrollLeft).toBe(expectedScrollLeft)
    },
  )

  it.for([
    { propertyName: 'flex-shrink', resizesTabs: true },
    { propertyName: 'background-color', resizesTabs: false },
  ])(
    'treats the end of a $propertyName transition as a tab resize: $resizesTabs',
    async ({ propertyName, resizesTabs }) => {
      const scrollIntoView = vi.spyOn(HTMLElement.prototype, 'scrollIntoView')
      renderComponent()
      await waitFor(() => expect(overflowObservers).toHaveLength(1))
      await waitFor(() =>
        expect(overflowObservers[0].checkOverflow).toHaveBeenCalled(),
      )
      await nextTick()
      scrollIntoView.mockClear()
      overflowObservers[0].checkOverflow.mockClear()

      screen.getByRole('tab', { name: 'Second workflow' }).dispatchEvent(
        Object.assign(new Event('transitionend', { bubbles: true }), {
          propertyName,
        }),
      )
      await nextTick()

      expect(overflowObservers[0].checkOverflow).toHaveBeenCalledTimes(
        resizesTabs ? 1 : 0,
      )
      expect(scrollIntoView).toHaveBeenCalledTimes(resizesTabs ? 1 : 0)
    },
  )
})

describe('WorkflowTabs scrolling', () => {
  it.for([
    {
      name: 'pixel',
      deltaX: 0,
      deltaY: 7,
      deltaMode: WheelEvent.DOM_DELTA_PIXEL,
      expectedLeft: 7,
    },
    {
      name: 'line',
      deltaX: 0,
      deltaY: 2,
      deltaMode: WheelEvent.DOM_DELTA_LINE,
      expectedLeft: 32,
    },
    {
      name: 'page',
      deltaX: 0,
      deltaY: 1,
      deltaMode: WheelEvent.DOM_DELTA_PAGE,
      expectedLeft: 320,
    },
    {
      name: 'vertical-dominant diagonal',
      deltaX: 2,
      deltaY: 7,
      deltaMode: WheelEvent.DOM_DELTA_PIXEL,
      expectedLeft: 7,
    },
  ])(
    'handles $name wheel input once',
    ({ deltaX, deltaY, deltaMode, expectedLeft }) => {
      renderComponent()
      const tabStrip = screen.getByTestId('workflow-tab-strip')
      const scrollBy = vi.fn()
      tabStrip.scrollBy = scrollBy
      Object.defineProperty(tabStrip, 'clientWidth', { value: 320 })
      const event = new WheelEvent('wheel', {
        deltaX,
        deltaY,
        deltaMode,
        cancelable: true,
      })

      tabStrip.dispatchEvent(event)

      expect(scrollBy).toHaveBeenCalledExactlyOnceWith({ left: expectedLeft })
      expect(event.defaultPrevented).toBe(true)
    },
  )

  it('preserves horizontal wheel input', () => {
    renderComponent()
    const tabStrip = screen.getByTestId('workflow-tab-strip')
    const scrollBy = vi.fn()
    tabStrip.scrollBy = scrollBy
    const event = new WheelEvent('wheel', {
      deltaX: 7,
      cancelable: true,
    })

    tabStrip.dispatchEvent(event)

    expect(scrollBy).not.toHaveBeenCalled()
    expect(event.defaultPrevented).toBe(false)
  })

  it.for(['ctrlKey', 'metaKey'] as const)(
    'preserves %s-modified wheel input',
    (modifier) => {
      renderComponent()
      const tabStrip = screen.getByTestId('workflow-tab-strip')
      const scrollBy = vi.fn()
      tabStrip.scrollBy = scrollBy
      const event = new WheelEvent('wheel', {
        deltaY: 7,
        cancelable: true,
      })
      Object.defineProperty(event, modifier, { value: true })

      tabStrip.dispatchEvent(event)

      expect(scrollBy).not.toHaveBeenCalled()
      expect(event.defaultPrevented).toBe(false)
    },
  )

  it('does not reveal the active tab after unrelated overflow measurements', async () => {
    const workflowStore = useWorkflowStore()
    const workflow = await workflowStore.createTemporary('active.json').load()
    assert(workflow)
    const scrollIntoView = vi.spyOn(HTMLElement.prototype, 'scrollIntoView')
    const { unmount } = renderComponent()
    await waitFor(() => expect(overflowObservers).toHaveLength(1))
    workflowStore.attachWorkflow(workflow, 0)
    workflowStore.activeWorkflow = workflow
    await waitFor(() =>
      expect(overflowObservers[0].checkOverflow).toHaveBeenCalled(),
    )
    await nextTick()
    await nextTick()

    scrollIntoView.mockClear()
    overflowObservers[0].checkOverflow.mockClear()
    overflowObservers[0].isOverflowing.value = true

    overflowObservers[0].checkOverflow()
    overflowObservers[0].checkOverflow()
    await nextTick()

    expect(scrollIntoView).not.toHaveBeenCalled()

    unmount()
  })
})
