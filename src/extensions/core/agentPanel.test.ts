import { fromPartial } from '@total-typescript/shoehorn'
vi.mock(import('firebase/auth'))
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi
} from 'vitest'
import type { Mocked } from 'vitest'
import { computed, defineComponent, effectScope, nextTick, ref } from 'vue'
import type { EffectScope } from 'vue'
import { useCurrentUser } from '@/composables/auth/useCurrentUser'
let setupScope: EffectScope
import { useAgentConsentStore } from '@/workbench/extensions/agent/stores/agent/agentConsentStore'
import { useAgentConsentIntroductionStore } from '@/workbench/extensions/agent/stores/agent/agentConsentIntroductionStore'
import { registerWorkflowTabActivityTracker } from '@/workbench/extensions/agent/services/agent/workflowTabActivityTracker'

import type { ComfyExtension } from '@/types/comfy'
import { useOnboardingTourStore } from '@/platform/onboarding/onboardingTourStore'
import { AGENT_CONSENT_OFFER_DECLINED_SETTING_ID } from '@/platform/settings/constants/agent'
import { useSettingStore } from '@/platform/settings/settingStore'
import type { EntryPath } from '@/platform/onboarding/onboardingTours'
import type { useFirstRunEntry } from '@/renderer/extensions/firstRunTour/gettingStarted/firstRunEntry'
import {
  CONSENT_DIALOG_KEY,
  useAgentConsent
} from '@/workbench/extensions/agent/composables/agent/useAgentConsent'
import type { ConsentOfferHooks } from '@/workbench/extensions/agent/composables/agent/useAgentConsent'
import { useTelemetry } from '@/platform/telemetry'
import type { AgentConsentTrigger } from '@/platform/telemetry/types'
import type { useExtensionService } from '@/services/extensionService'
import { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { createTestSubgraph } from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { useAgentComposerStore } from '@/workbench/extensions/agent/stores/agent/agentComposerStore'
import { useDialogStore } from '@/stores/dialogStore'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'
import { createMockLoadedWorkflow } from '@/utils/__tests__/litegraphTestUtils'
import {
  createMockCanvasRenderingContext2D,
  createTestCanvas
} from '@/utils/__tests__/canvasTestUtils'
import { toNodeId } from '@/types/nodeId'
import { createNodeLocatorId } from '@/types/nodeIdentification'

let agentStore: Mocked<ReturnType<typeof useAgentPanelStore>>
let workflowStore: ReturnType<typeof useWorkflowStore>
let consentStore: ReturnType<typeof useAgentConsentStore>
let workspaceStore: ReturnType<typeof useTeamWorkspaceStore>

const currentUser = ref<{ id: string } | null>({ id: 'account-a' })
const isAuthInitialized = ref(true)
type FirstRunScreenState = 'released' | 'visible' | 'handoff'
const firstRunScreenState = ref<FirstRunScreenState>('released')
const gettingStartedVisible = computed(
  () => firstRunScreenState.value === 'visible'
)
const firstRunHoldsScreen = computed(
  () => firstRunScreenState.value !== 'released'
)
const isLocalFirstRun = ref(false)
const activeTour = ref<EntryPath | null>(null)
let startupDecision: Promise<boolean> = Promise.resolve(true)
const ACTIVATION_VISITS_STORAGE_KEY = 'Comfy.AgentPanel.activationVisits'

function showFirstRunScreen(): void {
  firstRunScreenState.value = 'visible'
}

function releaseFirstRunScreen(): void {
  firstRunScreenState.value = 'released'
}

function beginFirstRunScreenHandoff(): void {
  firstRunScreenState.value = 'handoff'
}

vi.mock(import('@/composables/auth/useCurrentUser'))

vi.mock(import('@/platform/telemetry/reportError'))
vi.mock(import('@/platform/telemetry'))

vi.mock(
  import('@/workbench/extensions/agent/composables/agent/useAgentConsent'),
  { spy: true }
)

const mockedConsent = fromPartial<ReturnType<typeof useAgentConsent>>({
  withConsent: vi.fn(
    async (
      _trigger: AgentConsentTrigger,
      onAccept: () => void,
      hooks?: ConsentOfferHooks
    ) => {
      if (hooks?.canShow?.() === false) return
      hooks?.onShown?.()
      onAccept()
    }
  ),
  resumeAcceptAfterReload: vi.fn(async () => {})
})
let realResumeAcceptAfterReload: ReturnType<
  typeof useAgentConsent
>['resumeAcceptAfterReload']

const mocks = vi.hoisted(() => ({
  capturedExtensions: [] as ComfyExtension[],
  failNextRegistration: false,
  isCloud: true,
  isDesktop: false
}))

vi.mock(import('@/platform/distribution/types'), () => ({
  DISTRIBUTION: __DISTRIBUTION__,
  get isCloud() {
    return mocks.isCloud
  },
  isNightly: __IS_NIGHTLY__,
  get isDesktop() {
    return mocks.isDesktop
  }
}))

vi.mock(
  import('@/renderer/extensions/firstRunTour/gettingStarted/firstRunEntry'),
  () => ({
    useFirstRunEntry: () =>
      fromPartial<ReturnType<typeof useFirstRunEntry>>({
        gettingStartedVisible,
        firstRunHoldsScreen,
        isLocalFirstRun,
        whenStartupDecided: () => startupDecision
      })
  })
)

vi.mock(import('@/services/extensionService'), () => ({
  useExtensionService: () =>
    fromPartial<ReturnType<typeof useExtensionService>>({
      registerExtension: (ext: ComfyExtension) => {
        if (mocks.failNextRegistration) {
          mocks.failNextRegistration = false
          throw new Error(`Extension named '${ext.name}' already registered.`)
        }
        mocks.capturedExtensions.push(ext)
      }
    })
}))

vi.mock(
  import('@/workbench/extensions/agent/services/agent/workflowTabActivityTracker'),
  () => ({
    registerWorkflowTabActivityTracker: vi.fn(() => () => {})
  })
)

const READY_AGENT = { state: 'ready', reason: null } as const

function setAgentReady(ready: boolean): void {
  Object.assign(agentStore, {
    comfyAgent: ready ? { ...READY_AGENT } : undefined
  })
}

const { registerAgentPanelExtension } = await import('./agentPanel')
const importRegistrationCount = mocks.capturedExtensions.length

function attemptRegistration(): unknown {
  try {
    registerAgentPanelExtension()
  } catch (error) {
    return error
  }
}

mocks.failNextRegistration = true
const failedRegistrationError = attemptRegistration()
registerAgentPanelExtension()
const registrationsAfterRetry = mocks.capturedExtensions.length

const flush = (): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, 0))

const notOffered = async () =>
  vi.mocked(
    (await import('@/platform/telemetry')).useTelemetry()!
      .trackAgentConsentNotOffered
  )

const offerExited = async () =>
  vi.mocked(
    (await import('@/platform/telemetry')).useTelemetry()!
      .trackAgentConsentOfferExited
  )

async function loadEntryAndSetup(): Promise<void> {
  registerAgentPanelExtension()
  const ext = mocks.capturedExtensions.find(
    (e) => e.name === 'Comfy.AgentPanel'
  )
  expect(ext).toBeDefined()
  await setupScope.run(() =>
    ext!.setup!({} as Parameters<NonNullable<ComfyExtension['setup']>>[0])
  )
  await nextTick()
}

/** Turns back on the Desktop startup introduction that ships switched off. */
function enableAutomaticIntroduction(): void {
  Object.assign(agentStore, {
    onboarding: { ...agentStore.onboarding, automaticIntroduction: true }
  })
}

function useHostOnboarding(): void {
  Object.assign(agentStore, { onboarding: undefined })
}

const DESKTOP_APPROVAL_KEY = 'global-desktop-login-confirm'
const EmptyDialog = defineComponent(() => () => null)

function openDialog(key = DESKTOP_APPROVAL_KEY): void {
  useDialogStore().showDialog({ key, component: EmptyDialog })
}

function closeDialog(key = DESKTOP_APPROVAL_KEY): void {
  useDialogStore().closeDialog({ key })
}

describe('AgentPanel extension flag gate', () => {
  afterEach(() => {
    setupScope.stop()
  })

  beforeEach(() => {
    const currentUserService = vi.mocked(useCurrentUser())
    currentUserService.resolvedUserInfo = computed(() => currentUser.value)
    currentUserService.isAuthInitialized = computed(
      () => isAuthInitialized.value
    )
    currentUserService.isLoggedIn = computed(() => currentUser.value !== null)
    mocks.isCloud = true
    mocks.isDesktop = false
    setupScope = effectScope()
    currentUser.value = { id: 'account-a' }
    isAuthInitialized.value = true
    consentStore = useAgentConsentStore()
    realResumeAcceptAfterReload = useAgentConsent().resumeAcceptAfterReload
    vi.mocked(useAgentConsent).mockReturnValue(mockedConsent)
    workspaceStore = useTeamWorkspaceStore()
    Object.assign(workspaceStore, {
      activeWorkspaceId: 'workspace-a',
      isSwitching: false
    })
    Object.assign(consentStore, { accepted: true })
    Object.assign(consentStore, { identity: 'account-a/workspace-a' })
    vi.mocked(consentStore.load).mockResolvedValue(false)
    agentStore = vi.mocked(useAgentPanelStore())
    agentStore.consentAccepted = false
    workflowStore = useWorkflowStore()
    agentStore.close.mockClear()
    agentStore.enabled = false
    Object.assign(agentStore, { comfyAgent: undefined })
    agentStore.isOpen = true
    setAgentReady(false)
    releaseFirstRunScreen()
    isLocalFirstRun.value = false
    activeTour.value = null
    startupDecision = Promise.resolve(true)
    vi.spyOn(useOnboardingTourStore(), 'activeTour', 'get').mockImplementation(
      () => activeTour.value
    )
    localStorage.clear()
    useCanvasStore().stopNodePicking()
    workflowStore.activeWorkflow = createMockLoadedWorkflow({
      instanceId: 'first-workflow-instance',
      path: 'workflows/first.json'
    })
  })

  describe('Desktop consent introduction', () => {
    beforeEach(() => {
      mocks.isCloud = false
      mocks.isDesktop = true
      enableAutomaticIntroduction()
      setAgentReady(true)
      Object.assign(consentStore, { accepted: false, isChecking: false })
      agentStore.isOpen = false
      vi.mocked(useAgentConsent().withConsent).mockImplementation(
        async (_trigger, _onAccept, hooks) => {
          if (hooks?.canShow?.() === false) return
          hooks?.onShown?.()
        }
      )
    })

    it('keeps Local introduction independent of Cloud refusal during the activation window', async () => {
      useSettingStore().settingValues[AGENT_CONSENT_OFFER_DECLINED_SETTING_ID] =
        true
      await loadEntryAndSetup()
      await flush()

      expect(agentStore.isVisible).toBe(true)
      expect(useAgentConsent().withConsent).toHaveBeenCalledOnce()
    })

    it.for([
      { session: 'signed out', user: null, visits: '0' },
      {
        session: 'signed in on first visit',
        user: { id: 'account-a' },
        visits: '0'
      },
      {
        session: 'signed in on second visit',
        user: { id: 'account-a' },
        visits: '1'
      }
    ])('offers consent on startup when $session', async ({ user, visits }) => {
      currentUser.value = user
      localStorage.setItem(ACTIVATION_VISITS_STORAGE_KEY, visits)
      localStorage.setItem(
        'Comfy.AgentConsent.AutoShown.account-a.workspace-a',
        'true'
      )

      await loadEntryAndSetup()
      await flush()

      expect(useAgentConsent().withConsent).toHaveBeenCalledOnce()
      expect(agentStore.isVisible).toBe(true)
      expect(vi.mocked(useAgentConsent().withConsent).mock.calls[0][0]).toBe(
        'first_load'
      )
    })

    it.for([
      { surface: 'dialog', hold: openDialog, release: closeDialog },
      {
        surface: 'tour',
        hold: () => {
          activeTour.value = 'appMode'
        },
        release: () => {
          activeTour.value = null
        }
      }
    ])(
      'waits for an active $surface before offering signed-out consent',
      async ({ hold, release }) => {
        currentUser.value = null
        hold()

        await loadEntryAndSetup()
        await flush()
        expect(useAgentConsent().withConsent).not.toHaveBeenCalled()

        release()
        await flush()

        expect(useAgentConsent().withConsent).toHaveBeenCalledOnce()
      }
    )

    it('queues consent after sign-in from another entry despite a previous introduction response', async () => {
      currentUser.value = null
      localStorage.setItem(
        'Comfy.AgentConsent.IntroductionResponded.signed-out',
        'true'
      )

      await loadEntryAndSetup()
      await flush()
      expect(useAgentConsent().withConsent).not.toHaveBeenCalled()

      agentStore.close('close_button')

      currentUser.value = { id: 'account-b' }
      Object.assign(workspaceStore, { activeWorkspaceId: 'workspace-b' })
      Object.assign(consentStore, { identity: 'account-b/workspace-b' })
      await flush()

      expect(useAgentConsent().withConsent).toHaveBeenCalledOnce()
      expect(agentStore.isVisible).toBe(false)
      expect(
        localStorage.getItem(
          'Comfy.AgentConsent.IntroductionResponded.signed-out'
        )
      ).toBe('true')
    })

    it.for([
      {
        restore: 'auth',
        user: null,
        initialized: false,
        workspaceId: 'workspace-a'
      },
      {
        restore: 'workspace',
        user: { id: 'account-a' },
        initialized: true,
        workspaceId: null
      }
    ])(
      'opens only the second-visit panel when initial $restore arrives late after an earlier Skip',
      async ({ user, initialized, workspaceId }) => {
        currentUser.value = user
        isAuthInitialized.value = initialized
        Object.assign(workspaceStore, { activeWorkspaceId: workspaceId })
        Object.assign(consentStore, { identity: null })
        localStorage.setItem(
          'Comfy.AgentConsent.IntroductionResponded.account-a.workspace-a',
          'true'
        )
        localStorage.setItem(ACTIVATION_VISITS_STORAGE_KEY, '1')
        await loadEntryAndSetup()
        await flush()

        currentUser.value = { id: 'account-a' }
        Object.assign(workspaceStore, { activeWorkspaceId: 'workspace-a' })
        Object.assign(consentStore, { identity: 'account-a/workspace-a' })
        isAuthInitialized.value = true
        await flush()

        expect(agentStore.isVisible).toBe(true)
        expect(useAgentConsent().withConsent).not.toHaveBeenCalled()
      }
    )

    it('keeps an external sign-in queued until its workspace resolves', async () => {
      currentUser.value = null
      Object.assign(consentStore, { identity: null })
      localStorage.setItem(
        'Comfy.AgentConsent.IntroductionResponded.signed-out',
        'true'
      )
      await loadEntryAndSetup()
      await flush()
      openDialog()

      currentUser.value = { id: 'account-b' }
      await flush()
      Object.assign(consentStore, { identity: 'account-b/workspace-b' })
      await flush()
      closeDialog()
      await flush()

      expect(useAgentConsent().withConsent).toHaveBeenCalledOnce()
    })

    it.for([
      { session: 'signed out', user: null },
      { session: 'signed in', user: { id: 'account-a' } }
    ])(
      'remembers a $session Skip across launches and opens the panel only for the two activation visits',
      async ({ user }) => {
        currentUser.value = user
        vi.mocked(useAgentConsent().withConsent).mockImplementationOnce(
          async (_trigger, _onAccept, hooks) => {
            if (hooks?.canShow?.() === false) return
            useAgentConsentIntroductionStore().markResponded()
          }
        )
        const relaunch = async (): Promise<void> => {
          agentStore.close('close_button')
          setupScope.stop()
          setupScope = effectScope()
          await loadEntryAndSetup()
          await flush()
        }

        await loadEntryAndSetup()
        await flush()
        expect(useAgentConsent().withConsent).toHaveBeenCalledOnce()
        expect(agentStore.isVisible).toBe(true)

        await relaunch()
        expect(agentStore.isVisible).toBe(true)
        expect(localStorage.getItem(ACTIVATION_VISITS_STORAGE_KEY)).toBe('2')
        expect(useAgentConsent().withConsent).toHaveBeenCalledOnce()

        await relaunch()
        expect(agentStore.isVisible).toBe(false)
        expect(useAgentConsent().withConsent).toHaveBeenCalledOnce()
      }
    )

    it.for([
      {
        host: 'a Desktop build',
        cloud: false,
        desktop: true,
        bridge: undefined
      },
      {
        host: 'a browser tab on local Core',
        cloud: false,
        desktop: false,
        bridge: undefined
      },
      {
        host: 'a remote Desktop view',
        cloud: false,
        desktop: false,
        bridge: { isRemote: () => true }
      },
      {
        host: 'Cloud',
        cloud: true,
        desktop: false,
        bridge: undefined
      }
    ])(
      'leaves the panel closed after two activation visits in $host',
      async ({ cloud, desktop, bridge }) => {
        mocks.isCloud = cloud
        mocks.isDesktop = desktop
        window.__comfyDesktop2 = bridge
        useHostOnboarding()
        if (desktop) enableAutomaticIntroduction()
        onTestFinished(() => {
          delete window.__comfyDesktop2
        })
        localStorage.setItem(ACTIVATION_VISITS_STORAGE_KEY, '2')

        await loadEntryAndSetup()
        await flush()

        expect(agentStore.isVisible).toBe(false)
        expect(useAgentConsent().withConsent).not.toHaveBeenCalled()
      }
    )

    it.for([
      { restored: 'closed', isOpen: false },
      { restored: 'open', isOpen: true }
    ])(
      'preserves a restored $restored panel without a card after two activation visits',
      async ({ isOpen }) => {
        agentStore.isOpen = isOpen
        localStorage.setItem(ACTIVATION_VISITS_STORAGE_KEY, '2')

        await loadEntryAndSetup()
        await flush()

        expect(agentStore.isVisible).toBe(isOpen)
        expect(useAgentConsent().withConsent).not.toHaveBeenCalled()
      }
    )

    it.for([
      {
        session: 'signed out',
        user: null,
        reports: []
      },
      {
        session: 'signed in',
        user: { id: 'account-a' },
        reports: [[{ reason: 'storage_unavailable' }]]
      }
    ])(
      'keeps an unanswered $session introduction bounded when storage cannot be written',
      async ({ user, reports }) => {
        currentUser.value = user
        vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
          throw new Error('Storage unavailable')
        })

        await loadEntryAndSetup()
        await flush()

        expect(agentStore.isVisible).toBe(false)
        expect(useAgentConsent().withConsent).not.toHaveBeenCalled()
        expect((await notOffered()).mock.calls).toEqual(reports)
      }
    )

    it.for([
      { session: 'signed out', user: null, scope: 'signed-out' },
      {
        session: 'signed in',
        user: { id: 'account-a' },
        scope: 'account-a.workspace-a'
      }
    ])(
      'stays silent for an answered $session introduction when storage cannot be written',
      async ({ user, scope }) => {
        currentUser.value = user
        localStorage.setItem(
          `Comfy.AgentConsent.IntroductionResponded.${scope}`,
          'true'
        )
        vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
          throw new Error('Storage unavailable')
        })

        await loadEntryAndSetup()
        await flush()

        expect(agentStore.isVisible).toBe(false)
        expect(useAgentConsent().withConsent).not.toHaveBeenCalled()
        expect(await notOffered()).not.toHaveBeenCalled()
      }
    )

    it.for([
      { state: 'unknown', agent: undefined },
      { state: 'starting', agent: { state: 'starting', reason: null } },
      { state: 'failed', agent: { state: 'failed', reason: 'not_found' } }
    ] as const)(
      'does not offer or open for $state, but recovers on late readiness',
      async ({ agent }) => {
        currentUser.value = null
        Object.assign(agentStore, { comfyAgent: agent, flagsSettled: true })
        await loadEntryAndSetup()
        await flush()
        expect(agentStore.isVisible).toBe(false)
        expect(useAgentConsent().withConsent).not.toHaveBeenCalled()

        setAgentReady(true)
        await flush()
        expect(agentStore.isVisible).toBe(true)
        expect(useAgentConsent().withConsent).toHaveBeenCalledOnce()
      }
    )

    it('offers again on a later startup when the earlier card was only dismissed', async () => {
      currentUser.value = null
      vi.mocked(useAgentConsent().withConsent).mockImplementation(
        async (_trigger, _onAccept, hooks) => {
          hooks?.onShown?.()
          openDialog(CONSENT_DIALOG_KEY)
          await nextTick()
          closeDialog(CONSENT_DIALOG_KEY)
        }
      )

      await loadEntryAndSetup()
      await flush()
      expect(useAgentConsent().withConsent).toHaveBeenCalledOnce()
      expect(
        useAgentConsentIntroductionStore().hasResponded('signed-out')
      ).toBe(false)
      setAgentReady(true)
      await flush()
      expect(useAgentConsent().withConsent).toHaveBeenCalledOnce()
      setupScope.stop()
      setupScope = effectScope()

      await loadEntryAndSetup()
      await flush()

      expect(useAgentConsent().withConsent).toHaveBeenCalledTimes(2)
      expect(
        useAgentConsentIntroductionStore().hasResponded('signed-out')
      ).toBe(false)
    })

    it('waits for auth initialization before treating startup as signed out', async () => {
      currentUser.value = null
      isAuthInitialized.value = false

      await loadEntryAndSetup()
      await flush()
      expect(useAgentConsent().withConsent).not.toHaveBeenCalled()

      isAuthInitialized.value = true
      await flush()

      expect(useAgentConsent().withConsent).toHaveBeenCalledOnce()
    })

    it('suppresses a deferred introduction after a manual response', async () => {
      currentUser.value = null
      showFirstRunScreen()

      await loadEntryAndSetup()
      await flush()
      expect(useAgentConsent().withConsent).not.toHaveBeenCalled()

      useAgentConsentIntroductionStore().markResponded()
      releaseFirstRunScreen()
      await flush()

      expect(useAgentConsent().withConsent).not.toHaveBeenCalled()
    })

    it('does not ask again while a signed-out acceptance continues through sign-in', async () => {
      currentUser.value = null
      localStorage.setItem(
        'Comfy.AgentConsent.IntroductionResponded.signed-out',
        'true'
      )
      Object.assign(useAgentConsentIntroductionStore(), {
        isContinuingSignIn: true
      })
      await loadEntryAndSetup()
      await flush()

      currentUser.value = { id: 'account-b' }
      Object.assign(consentStore, { identity: 'account-b/workspace-a' })
      await flush()
      expect(useAgentConsent().withConsent).not.toHaveBeenCalled()

      Object.assign(consentStore, { accepted: true })
      Object.assign(useAgentConsentIntroductionStore(), {
        isContinuingSignIn: false
      })
      await flush()
      expect(useAgentConsent().withConsent).not.toHaveBeenCalled()
    })

    it('waits for server readiness before offering signed-out consent', async () => {
      currentUser.value = null
      setAgentReady(false)

      await loadEntryAndSetup()
      await flush()
      expect(useAgentConsent().withConsent).not.toHaveBeenCalled()

      setAgentReady(true)
      await flush()

      expect(useAgentConsent().withConsent).toHaveBeenCalledOnce()
    })

    it('defers signed-out consent until startup and the first-run screen release', async () => {
      currentUser.value = null
      showFirstRunScreen()
      let decide = (_: boolean) => {}
      startupDecision = new Promise<boolean>((resolve) => {
        decide = resolve
      })

      await loadEntryAndSetup()
      await flush()
      expect(useAgentConsent().withConsent).not.toHaveBeenCalled()
      decide(true)
      await flush()
      expect(useAgentConsent().withConsent).not.toHaveBeenCalled()

      releaseFirstRunScreen()
      await flush()

      expect(useAgentConsent().withConsent).toHaveBeenCalledOnce()
    })
  })

  describe('Desktop startup without the automatic introduction', () => {
    beforeEach(() => {
      setAgentReady(true)
      Object.assign(consentStore, { accepted: false, isChecking: false })
      agentStore.isOpen = false
    })

    const relaunch = async (): Promise<void> => {
      setupScope.stop()
      setupScope = effectScope()
      await loadEntryAndSetup()
      await flush()
    }

    it.for([
      { session: 'signed out', user: null },
      { session: 'signed in', user: { id: 'account-a' } }
    ])(
      'opens nothing by itself across three launches when $session',
      async ({ user }) => {
        mocks.isCloud = false
        mocks.isDesktop = true
        currentUser.value = user

        await loadEntryAndSetup()
        await flush()
        await relaunch()
        await relaunch()

        expect(agentStore.open).not.toHaveBeenCalled()
        expect(agentStore.isVisible).toBe(false)
        expect(useAgentConsent().withConsent).not.toHaveBeenCalled()
        expect(localStorage.getItem(ACTIVATION_VISITS_STORAGE_KEY)).toBeNull()
      }
    )

    it('still opens the panel on the first Cloud launch', async () => {
      await loadEntryAndSetup()
      await flush()

      expect(agentStore.open).toHaveBeenCalledExactlyOnceWith('activation')
    })
  })

  describe("a new local user's first session", () => {
    const DEFERRED_KEY = 'Comfy.AgentPanel.firstSessionDeferred.account-a'
    const AUTO_SHOWN_KEY = 'Comfy.AgentConsent.AutoShown.account-a.workspace-a'
    const deferredReports = async () =>
      (await notOffered()).mock.calls.filter(
        ([metadata]) => metadata.reason === 'first_session_deferred'
      )

    beforeEach(() => {
      mocks.isCloud = false
      mocks.isDesktop = true
      enableAutomaticIntroduction()
      isLocalFirstRun.value = true
      setAgentReady(true)
      Object.assign(consentStore, { accepted: false, isChecking: false })
      agentStore.isOpen = false
      vi.mocked(useAgentConsent().withConsent).mockImplementation(
        () => new Promise(() => {})
      )
    })

    it('keeps the panel closed and the card unoffered without spending an activation visit', async () => {
      await loadEntryAndSetup()
      await flush()

      expect(agentStore.open).not.toHaveBeenCalled()
      expect(useAgentConsent().withConsent).not.toHaveBeenCalled()
      expect(
        localStorage.getItem(ACTIVATION_VISITS_STORAGE_KEY),
        'the two automatic opens belong to the following launches'
      ).toBeNull()
      expect(await notOffered()).toHaveBeenCalledExactlyOnceWith({
        reason: 'first_session_deferred'
      })
      expect(localStorage.getItem(DEFERRED_KEY)).not.toBeNull()
    })

    it('keeps the one-shot browser offer for the next launch', async () => {
      mocks.isDesktop = false
      useHostOnboarding()

      await loadEntryAndSetup()
      await flush()

      expect(agentStore.open).not.toHaveBeenCalled()
      expect(useAgentConsent().withConsent).not.toHaveBeenCalled()
      expect(
        localStorage.getItem(AUTO_SHOWN_KEY),
        'the one-shot card is not claimed on the deferred launch'
      ).toBeNull()
      setupScope.stop()

      setupScope = effectScope()
      isLocalFirstRun.value = false
      await loadEntryAndSetup()
      await vi.waitFor(() =>
        expect(agentStore.open).toHaveBeenCalledExactlyOnceWith('activation')
      )
      expect(localStorage.getItem(ACTIVATION_VISITS_STORAGE_KEY)).toBe('1')
    })

    it('stays quiet when the templates dialog closes', async () => {
      openDialog('global-templates')

      await loadEntryAndSetup()
      await flush()
      closeDialog('global-templates')
      await flush()

      expect(useAgentConsent().withConsent).not.toHaveBeenCalled()
      expect(agentStore.open).not.toHaveBeenCalled()
    })

    it('reports the deferral once for a signed-out desktop user', async () => {
      currentUser.value = null

      await loadEntryAndSetup()
      await flush()

      expect(useAgentConsent().withConsent).not.toHaveBeenCalled()
      expect(await notOffered()).toHaveBeenCalledExactlyOnceWith({
        reason: 'first_session_deferred'
      })
    })

    it('stays quiet after the user signs in during the session', async () => {
      currentUser.value = null

      await loadEntryAndSetup()
      await flush()

      currentUser.value = { id: 'account-a' }
      Object.assign(consentStore, { identity: 'account-a/workspace-b' })
      await flush()
      await flush()

      expect(useAgentConsent().withConsent).not.toHaveBeenCalled()
      expect(agentStore.open).not.toHaveBeenCalled()
      expect((await notOffered()).mock.calls).toEqual(await deferredReports())
    })

    it('never shows a panel restored open by an earlier profile, and keeps it for the next launch', async () => {
      agentStore.isOpen = true
      let decide: (decided: boolean) => void = () => {}
      startupDecision = new Promise<boolean>((resolve) => {
        decide = resolve
      })

      await loadEntryAndSetup()
      await flush()
      expect(agentStore.isVisible, 'hidden before startup decides').toBe(false)

      decide(true)
      await flush()

      expect(agentStore.isVisible).toBe(false)
      expect(agentStore.isOpen, 'the stored preference survives').toBe(true)
      expect(useTelemetry()?.trackAgentPanelOpened).not.toHaveBeenCalled()
      expect(useTelemetry()?.trackAgentPanelClosed).not.toHaveBeenCalled()
    })

    it('keeps a restored-open panel hidden when startup times out', async () => {
      agentStore.isOpen = true
      startupDecision = Promise.resolve(false)

      await loadEntryAndSetup()
      await flush()

      expect(agentStore.isVisible).toBe(false)
      expect(agentStore.isOpen).toBe(true)
    })

    it('shows a restored-open panel once startup turns out not to be a first run', async () => {
      isLocalFirstRun.value = false
      agentStore.isOpen = true
      let decide: (decided: boolean) => void = () => {}
      startupDecision = new Promise<boolean>((resolve) => {
        decide = resolve
      })

      await loadEntryAndSetup()
      await flush()
      expect(agentStore.isVisible).toBe(false)

      decide(true)
      await flush()

      expect(agentStore.isVisible).toBe(true)
      expect(localStorage.getItem(DEFERRED_KEY)).toBeNull()
    })

    it('shows a restored-open panel at once for a user who finished the tutorial', async () => {
      isLocalFirstRun.value = false
      agentStore.isOpen = true
      const settingStore = useSettingStore()
      const get = settingStore.get.bind(settingStore)
      const spy = vi
        .spyOn(settingStore, 'get')
        .mockImplementation((key) =>
          key === 'Comfy.TutorialCompleted' ? true : get(key)
        )
      onTestFinished(() => spy.mockRestore())
      startupDecision = new Promise(() => {})

      await loadEntryAndSetup()
      await flush()

      expect(agentStore.isVisible).toBe(true)
    })

    it('defers only one launch', async () => {
      localStorage.setItem(DEFERRED_KEY, 'true')

      await loadEntryAndSetup()
      await vi.waitFor(() =>
        expect(agentStore.open).toHaveBeenCalledExactlyOnceWith('activation')
      )
      expect(await deferredReports()).toEqual([])
    })

    it('defers independently for each local user', async () => {
      localStorage.setItem(DEFERRED_KEY, 'true')
      localStorage.setItem('Comfy.userId', 'local-user-b')

      await loadEntryAndSetup()
      await flush()

      expect(agentStore.open).not.toHaveBeenCalled()
      expect(
        localStorage.getItem(
          'Comfy.AgentPanel.firstSessionDeferred.local-user-b'
        )
      ).toBe('true')
    })

    it('does not defer when the deferral cannot be remembered', async () => {
      const setItem = localStorage.setItem.bind(localStorage)
      const write = vi
        .spyOn(localStorage, 'setItem')
        .mockImplementation((key, value) => {
          if (key === DEFERRED_KEY) throw new DOMException('denied')
          setItem(key, value)
        })
      onTestFinished(() => write.mockRestore())

      await loadEntryAndSetup()
      await vi.waitFor(() =>
        expect(agentStore.open).toHaveBeenCalledExactlyOnceWith('activation')
      )
      expect(await deferredReports()).toEqual([])
    })

    it('shows a restored-open panel at once on cloud', async () => {
      mocks.isCloud = true
      useHostOnboarding()
      isLocalFirstRun.value = false
      agentStore.isOpen = true
      startupDecision = new Promise(() => {})

      await loadEntryAndSetup()
      await flush()

      expect(agentStore.isVisible).toBe(true)
    })

    it('still resumes an accept the sign-in reload interrupted', async () => {
      sessionStorage.setItem(
        'Comfy.AgentPanel.PendingSignInAccept',
        JSON.stringify({ draft: 'make it blue', savedAt: Date.now() })
      )
      onTestFinished(() =>
        sessionStorage.removeItem('Comfy.AgentPanel.PendingSignInAccept')
      )

      await loadEntryAndSetup()

      expect(
        useAgentConsent().resumeAcceptAfterReload
      ).toHaveBeenCalledExactlyOnceWith('make it blue')
    })
  })

  it('attributes automatic acceptance with a restored open preference to the consent card', async () => {
    setAgentReady(true)
    Object.assign(consentStore, { accepted: false, isChecking: false })
    vi.mocked(useAgentConsent().withConsent).mockImplementationOnce(
      async (_trigger, onAccept, hooks) => {
        hooks?.onShown?.()
        await Promise.resolve().then(() => {
          Object.assign(consentStore, { accepted: true })
        })
        onAccept()
      }
    )
    expect(agentStore.isOpen).toBe(true)

    await loadEntryAndSetup()
    await vi.waitFor(() => expect(agentStore.isVisible).toBe(true))

    expect(useAgentConsent().withConsent).toHaveBeenCalledOnce()
    expect(vi.mocked(useAgentConsent().withConsent).mock.calls[0][0]).toBe(
      'first_load'
    )
    expect(agentStore.open).not.toHaveBeenCalled()
    expect(
      useTelemetry()?.trackAgentPanelOpened
    ).toHaveBeenCalledExactlyOnceWith({ source: 'restored' })
  })

  it.for([
    { session: 'cloud logged in without consent', user: { id: 'account-a' } },
    { session: 'local logged out', user: null }
  ])('opens after startup for $session', async ({ user }) => {
    setAgentReady(true)
    currentUser.value = user
    Object.assign(consentStore, { accepted: false, isChecking: false })
    agentStore.isOpen = false

    await loadEntryAndSetup()
    await vi.waitFor(() =>
      expect(agentStore.open).toHaveBeenCalledWith('activation')
    )

    expect(agentStore.isVisible).toBe(true)
    expect(localStorage.getItem(ACTIVATION_VISITS_STORAGE_KEY)).toBe('1')
    if (user)
      expect(await offerExited()).toHaveBeenCalledWith({
        exit: 'activation_opened_panel',
        stage: 'offer',
        retry_armed: false
      })
  })

  it('waits for the general onboarding decision before activation', async () => {
    setAgentReady(true)
    agentStore.isOpen = false
    let decide = (_: boolean) => {}
    startupDecision = new Promise<boolean>((resolve) => {
      decide = resolve
    })

    await loadEntryAndSetup()
    expect(agentStore.open).not.toHaveBeenCalled()

    decide(true)
    await vi.waitFor(() =>
      expect(agentStore.open).toHaveBeenCalledExactlyOnceWith('activation')
    )
  })

  it('opens again on the second visit and completes the discovery window', async () => {
    localStorage.setItem(ACTIVATION_VISITS_STORAGE_KEY, '1')
    setAgentReady(true)
    agentStore.isOpen = false

    await loadEntryAndSetup()
    await vi.waitFor(() =>
      expect(agentStore.open).toHaveBeenCalledExactlyOnceWith('activation')
    )

    expect(localStorage.getItem(ACTIVATION_VISITS_STORAGE_KEY)).toBe('2')
  })

  it('counts a visit when the persisted panel is already open', async () => {
    localStorage.setItem(ACTIVATION_VISITS_STORAGE_KEY, '1')
    setAgentReady(true)
    Object.assign(consentStore, { accepted: true, isChecking: false })
    agentStore.isOpen = true

    await loadEntryAndSetup()
    await vi.waitFor(() =>
      expect(localStorage.getItem(ACTIVATION_VISITS_STORAGE_KEY)).toBe('2')
    )

    expect(agentStore.open).not.toHaveBeenCalled()
  })

  it('preserves a closed preference after the two-visit discovery window', async () => {
    localStorage.setItem(ACTIVATION_VISITS_STORAGE_KEY, '2')
    setAgentReady(true)
    Object.assign(consentStore, { accepted: false, isChecking: false })
    agentStore.isOpen = false
    let finishConsentRead = (_: boolean) => {}
    const consentRead = new Promise<boolean>((resolve) => {
      finishConsentRead = resolve
    })
    vi.mocked(consentStore.load).mockReturnValueOnce(consentRead)
    let decideStartup = (_: boolean) => {}
    startupDecision = new Promise<boolean>((resolve) => {
      decideStartup = resolve
    })

    await loadEntryAndSetup()
    await vi.waitFor(() => expect(consentStore.load).toHaveBeenCalledOnce())
    finishConsentRead(false)
    await consentRead
    decideStartup(true)
    await startupDecision

    expect(agentStore.isOpen).toBe(false)
    expect(agentStore.open).not.toHaveBeenCalled()
    expect(useAgentConsent().withConsent).not.toHaveBeenCalled()
    expect(localStorage.getItem(ACTIVATION_VISITS_STORAGE_KEY)).toBe('2')
    expect(await offerExited()).toHaveBeenCalledWith({
      exit: 'activation_window_complete',
      stage: 'startup',
      retry_armed: false
    })
  })

  it('keeps a second-visit panel closed when consent finishes after dismissal', async () => {
    localStorage.setItem(ACTIVATION_VISITS_STORAGE_KEY, '1')
    setAgentReady(true)
    Object.assign(consentStore, { accepted: false, isChecking: false })
    agentStore.isOpen = true
    let accept = () => {}
    let finish = () => {}
    const pending = new Promise<void>((resolve) => {
      finish = resolve
    })
    vi.mocked(useAgentConsent().withConsent).mockImplementationOnce(
      async (_trigger, onAccept) => {
        accept = onAccept
        await pending
      }
    )

    await loadEntryAndSetup()
    await vi.waitFor(() =>
      expect(useAgentConsent().withConsent).toHaveBeenCalledOnce()
    )
    await vi.waitFor(() =>
      expect(localStorage.getItem(ACTIVATION_VISITS_STORAGE_KEY)).toBe('2')
    )

    agentStore.close('close_button')
    accept()
    finish()
    await pending

    expect(agentStore.isOpen).toBe(false)
    expect(agentStore.open).not.toHaveBeenCalled()
  })

  it('does not reopen a dismissed activation panel after flag synchronization', async () => {
    setAgentReady(true)
    agentStore.isOpen = false

    await loadEntryAndSetup()
    await vi.waitFor(() =>
      expect(agentStore.open).toHaveBeenCalledExactlyOnceWith('activation')
    )

    agentStore.close('close_button')
    setAgentReady(false)
    await nextTick()
    setAgentReady(true)
    await flush()

    expect(agentStore.isOpen).toBe(false)
    expect(agentStore.open).toHaveBeenCalledOnce()
  })

  it('keeps the panel closed if the feature is disabled before acceptance', async () => {
    setAgentReady(true)
    Object.assign(consentStore, { accepted: false, isChecking: false })
    let accept = () => {}
    let finish = () => {}
    const pending = new Promise<void>((resolve) => {
      finish = resolve
    })
    vi.mocked(useAgentConsent().withConsent).mockImplementationOnce(
      async (_trigger, onAccept) => {
        accept = onAccept
        await pending
      }
    )

    await loadEntryAndSetup()
    await vi.waitFor(() =>
      expect(useAgentConsent().withConsent).toHaveBeenCalledOnce()
    )
    setAgentReady(false)
    await nextTick()
    accept()
    finish()
    await pending

    expect(agentStore.open).not.toHaveBeenCalled()
  })

  it('records the automatic offer only after the card is displayed', async () => {
    setAgentReady(true)
    Object.assign(consentStore, { accepted: false, isChecking: false })
    const key = 'Comfy.AgentConsent.AutoShown.account-a.workspace-a'
    let show = () => {}
    let finish = () => {}
    const pending = new Promise<void>((resolve) => {
      finish = resolve
    })
    vi.mocked(useAgentConsent().withConsent).mockImplementationOnce(
      async (_trigger, _onAccept, hooks) => {
        show = hooks?.onShown ?? show
        await pending
      }
    )

    await loadEntryAndSetup()
    await vi.waitFor(() =>
      expect(useAgentConsent().withConsent).toHaveBeenCalledOnce()
    )
    expect(localStorage.getItem(key)).not.toBe('true')
    await nextTick()
    await flush()
    expect(useAgentConsent().withConsent).toHaveBeenCalledOnce()

    show()
    expect(localStorage.getItem(key)).toBe('true')
    finish()
    await pending
  })

  it('offers once the gate flips on after starting off', async () => {
    Object.assign(consentStore, { accepted: false, isChecking: false })

    await loadEntryAndSetup()
    expect(useAgentConsent().withConsent).not.toHaveBeenCalled()

    setAgentReady(true)
    await nextTick()

    await vi.waitFor(() =>
      expect(useAgentConsent().withConsent).toHaveBeenCalledOnce()
    )
    expect(agentStore.open).not.toHaveBeenCalled()
  })

  const AUTO_SHOWN_KEY = 'Comfy.AgentConsent.AutoShown.account-a.workspace-a'

  it.for([
    {
      surface: 'the Getting Started screen is up',
      arrange: () => showFirstRunScreen()
    },
    {
      surface: 'a coachmark tour is active',
      arrange: () => void (activeTour.value = 'appMode')
    },
    {
      surface: 'the desktop sign-in approval is open',
      arrange: () => openDialog()
    }
  ])(
    'withholds the automatic offer while $surface, leaving the auto-shown key untouched',
    async ({ arrange }) => {
      setAgentReady(true)
      arrange()
      Object.assign(consentStore, { accepted: false, isChecking: false })

      await loadEntryAndSetup()
      await nextTick()
      await flush()

      expect(useAgentConsent().withConsent).not.toHaveBeenCalled()
      expect(localStorage.getItem(AUTO_SHOWN_KEY)).toBeNull()
      expect(agentStore.open).not.toHaveBeenCalled()
      expect(consentStore.load).toHaveBeenCalledOnce()
    }
  )

  it('offers in the same session once the Getting Started screen closes', async () => {
    setAgentReady(true)
    showFirstRunScreen()
    Object.assign(consentStore, { accepted: false, isChecking: false })

    await loadEntryAndSetup()
    await flush()
    expect(useAgentConsent().withConsent).not.toHaveBeenCalled()
    expect(await notOffered()).toHaveBeenCalledExactlyOnceWith({
      reason: 'first_run_screen'
    })
    expect(localStorage.getItem(AUTO_SHOWN_KEY)).toBeNull()

    releaseFirstRunScreen()
    await vi.waitFor(() =>
      expect(useAgentConsent().withConsent).toHaveBeenCalledOnce()
    )
    expect(localStorage.getItem(AUTO_SHOWN_KEY)).toBe('true')
  })

  it('keeps waiting when Getting Started closes straight into the first-run tour', async () => {
    setAgentReady(true)
    showFirstRunScreen()
    Object.assign(consentStore, { accepted: false, isChecking: false })

    await loadEntryAndSetup()
    await flush()

    beginFirstRunScreenHandoff()
    await flush()
    expect(useAgentConsent().withConsent).not.toHaveBeenCalled()

    activeTour.value = 'firstRun'
    releaseFirstRunScreen()
    await flush()
    expect(useAgentConsent().withConsent).not.toHaveBeenCalled()

    activeTour.value = null
    await vi.waitFor(() =>
      expect(useAgentConsent().withConsent).toHaveBeenCalledOnce()
    )
  })

  it('offers when neither Getting Started took the screen nor a tour is active', async () => {
    setAgentReady(true)
    Object.assign(consentStore, { accepted: false, isChecking: false })

    await loadEntryAndSetup()
    await vi.waitFor(() =>
      expect(useAgentConsent().withConsent).toHaveBeenCalledOnce()
    )

    expect(localStorage.getItem(AUTO_SHOWN_KEY)).toBe('true')
    expect(await notOffered()).not.toHaveBeenCalled()
  })

  it('waits for the startup decision before offering', async () => {
    setAgentReady(true)
    Object.assign(consentStore, { accepted: false, isChecking: false })
    let decide = (_: boolean) => {}
    startupDecision = new Promise<boolean>((resolve) => {
      decide = resolve
    })

    await loadEntryAndSetup()
    await nextTick()
    await flush()
    expect(useAgentConsent().withConsent).not.toHaveBeenCalled()

    decide(true)
    await vi.waitFor(() =>
      expect(useAgentConsent().withConsent).toHaveBeenCalledOnce()
    )
  })

  it('skips the automatic offer for the session when the boot never reports', async () => {
    setAgentReady(true)
    Object.assign(consentStore, { accepted: false, isChecking: false })
    startupDecision = Promise.resolve(false)

    await loadEntryAndSetup()
    await nextTick()
    await flush()

    expect(useAgentConsent().withConsent).not.toHaveBeenCalled()
    expect(localStorage.getItem(AUTO_SHOWN_KEY)).toBeNull()
    expect(consentStore.load).toHaveBeenCalledOnce()
  })

  it('offers once the tour that held it ends', async () => {
    setAgentReady(true)
    activeTour.value = 'appMode'
    Object.assign(consentStore, { accepted: false, isChecking: false })

    await loadEntryAndSetup()
    await nextTick()
    await flush()
    expect(useAgentConsent().withConsent).not.toHaveBeenCalled()

    activeTour.value = null
    await vi.waitFor(() =>
      expect(useAgentConsent().withConsent).toHaveBeenCalledOnce()
    )
    expect(localStorage.getItem(AUTO_SHOWN_KEY)).toBe('true')
  })

  it('waits for the startup decision before re-offering after a tour ends', async () => {
    setAgentReady(true)
    activeTour.value = 'appMode'
    Object.assign(consentStore, { accepted: false, isChecking: false })
    let decide = (_: boolean) => {}
    startupDecision = new Promise<boolean>((resolve) => {
      decide = resolve
    })

    await loadEntryAndSetup()
    await nextTick()
    await flush()
    activeTour.value = null
    await flush()
    expect(useAgentConsent().withConsent).not.toHaveBeenCalled()

    decide(true)
    await vi.waitFor(() =>
      expect(useAgentConsent().withConsent).toHaveBeenCalledOnce()
    )
  })

  it('does not re-offer while an offer is still in flight', async () => {
    setAgentReady(true)
    Object.assign(consentStore, { accepted: false, isChecking: false })
    let finish = () => {}
    const pending = new Promise<void>((resolve) => {
      finish = resolve
    })
    vi.mocked(useAgentConsent().withConsent).mockImplementationOnce(
      async () => {
        await pending
      }
    )

    await loadEntryAndSetup()
    await vi.waitFor(() =>
      expect(useAgentConsent().withConsent).toHaveBeenCalledOnce()
    )
    activeTour.value = 'appMode'
    await flush()
    activeTour.value = null
    await flush()

    expect(useAgentConsent().withConsent).toHaveBeenCalledOnce()
    finish()
    await flush()
  })

  it('withholds a card whose tour started while the offer was in flight, then re-offers', async () => {
    setAgentReady(true)
    Object.assign(consentStore, { accepted: false, isChecking: false })
    vi.mocked(useAgentConsent().withConsent).mockImplementationOnce(
      async (_trigger, _onAccept, hooks) => {
        activeTour.value = 'appMode'
        await flush()
        if (hooks?.canShow?.() === false) return
        hooks?.onShown?.()
      }
    )

    await loadEntryAndSetup()
    await vi.waitFor(() =>
      expect(useAgentConsent().withConsent).toHaveBeenCalledOnce()
    )
    await flush()
    expect(localStorage.getItem(AUTO_SHOWN_KEY)).toBe('false')
    expect(agentStore.open).not.toHaveBeenCalled()

    activeTour.value = null
    await vi.waitFor(() =>
      expect(useAgentConsent().withConsent).toHaveBeenCalledTimes(2)
    )
    expect(localStorage.getItem(AUTO_SHOWN_KEY)).toBe('true')
    expect(agentStore.open).not.toHaveBeenCalled()
  })

  it('stays silent after a tour ends when the saved consent cannot be read', async () => {
    setAgentReady(true)
    activeTour.value = 'appMode'
    Object.assign(consentStore, { accepted: false, isChecking: false })
    vi.mocked(consentStore.load).mockRejectedValue(new Error('offline'))

    await loadEntryAndSetup()
    activeTour.value = null
    await flush()

    expect(useAgentConsent().withConsent).not.toHaveBeenCalled()
  })

  describe('reports why the automatic offer stayed silent', () => {
    it.for([
      {
        reason: 'first_run_screen',
        arrange: () => {
          showFirstRunScreen()
        }
      },
      {
        reason: 'tour_active',
        arrange: () => {
          activeTour.value = 'appMode'
        }
      },
      {
        reason: 'dialog_open',
        arrange: () => {
          openDialog()
        }
      },
      {
        reason: 'boot_undecided',
        arrange: () => {
          startupDecision = Promise.resolve(false)
        }
      }
    ] as const)(
      'reports $reason once however often the offer re-runs',
      async ({ reason, arrange }) => {
        setAgentReady(true)
        Object.assign(consentStore, { accepted: false, isChecking: false })
        arrange()

        await loadEntryAndSetup()
        await nextTick()
        await flush()

        setAgentReady(false)
        await nextTick()
        setAgentReady(true)
        await nextTick()
        await flush()

        expect(await notOffered()).toHaveBeenCalledExactlyOnceWith({ reason })
        expect(useAgentConsent().withConsent).not.toHaveBeenCalled()
      }
    )

    it.for([
      {
        name: 'the user accepted',
        change: () => {
          Object.assign(consentStore, { accepted: true })
        }
      },
      {
        name: 'the panel was switched off',
        change: async () => {
          setAgentReady(false)
          await nextTick()
        }
      },
      {
        name: 'consent is being checked again',
        change: () => {
          Object.assign(consentStore, { isChecking: true })
        }
      }
    ])(
      'stays quiet about an undecided boot when $name meanwhile',
      async ({ change }) => {
        setAgentReady(true)
        Object.assign(consentStore, { accepted: false, isChecking: false })
        let decide = (_: boolean) => {}
        startupDecision = new Promise<boolean>((resolve) => {
          decide = resolve
        })

        await loadEntryAndSetup()
        await flush()
        change()
        decide(false)
        await flush()

        expect(await notOffered()).not.toHaveBeenCalled()
      }
    )

    it('reports the first-run screen over a dialog sitting on top of it', async () => {
      setAgentReady(true)
      showFirstRunScreen()
      openDialog()
      Object.assign(consentStore, { accepted: false, isChecking: false })

      await loadEntryAndSetup()
      await nextTick()
      await flush()

      expect(await notOffered()).toHaveBeenCalledExactlyOnceWith({
        reason: 'first_run_screen'
      })
      expect(useAgentConsent().withConsent).not.toHaveBeenCalled()
    })

    it('reports an in-flight tour against the workspace the offer was made for', async () => {
      setAgentReady(true)
      Object.assign(consentStore, { accepted: false, isChecking: false })
      localStorage.setItem(
        'Comfy.AgentConsent.AutoShown.account-a.workspace-b',
        'true'
      )
      vi.mocked(useAgentConsent().withConsent).mockImplementationOnce(
        async (_trigger, _onAccept, hooks) => {
          Object.assign(workspaceStore, { activeWorkspaceId: 'workspace-b' })
          activeTour.value = 'appMode'
          await flush()
          hooks?.canShow?.()
        }
      )

      await loadEntryAndSetup()
      await vi.waitFor(() =>
        expect(useAgentConsent().withConsent).toHaveBeenCalledOnce()
      )
      await flush()

      expect(await notOffered()).toHaveBeenCalledExactlyOnceWith({
        reason: 'tour_active'
      })
    })

    it('reports a reason again for a second workspace', async () => {
      setAgentReady(true)
      activeTour.value = 'appMode'
      Object.assign(consentStore, { accepted: false, isChecking: false })

      await loadEntryAndSetup()
      await flush()
      Object.assign(workspaceStore, { activeWorkspaceId: 'workspace-b' })
      Object.assign(consentStore, { identity: 'account-a/workspace-b' })
      await flush()

      expect(await notOffered()).toHaveBeenCalledTimes(2)
      expect(await notOffered()).toHaveBeenLastCalledWith({
        reason: 'tour_active'
      })
    })

    it.for([
      {
        name: 'the account or workspace is still unknown',
        arrange: () => {
          Object.assign(workspaceStore, { activeWorkspaceId: null })
        }
      },
      {
        name: 'the one-shot offer already happened',
        arrange: () => {
          localStorage.setItem(AUTO_SHOWN_KEY, 'true')
        }
      }
    ])('reports nothing for a held offer when $name', async ({ arrange }) => {
      setAgentReady(true)
      activeTour.value = 'appMode'
      Object.assign(consentStore, { accepted: false, isChecking: false })
      arrange()

      await loadEntryAndSetup()
      await nextTick()
      await flush()

      expect(await notOffered()).not.toHaveBeenCalled()
    })
  })

  describe('names the exit when the offer ends without naming a surface', () => {
    const rerunFlagGate = async (): Promise<void> => {
      setAgentReady(false)
      await nextTick()
      setAgentReady(true)
      await nextTick()
    }

    it.for([
      {
        exit: 'consent_unresolved',
        arrange: () => {
          Object.assign(consentStore, { isChecking: true })
        }
      },
      {
        exit: 'consent_already_accepted',
        arrange: () => {
          Object.assign(consentStore, { accepted: true })
        }
      },
      {
        exit: 'workspace_unresolved',
        arrange: () => {
          Object.assign(workspaceStore, { activeWorkspaceId: null })
        }
      },
      {
        exit: 'workspace_switching',
        arrange: () => {
          Object.assign(workspaceStore, { isSwitching: true })
        }
      },
      {
        // The one-shot key silences `agent_consent_not_offered` outright, so
        // this is the case that most needs its own event rather than a reason.
        exit: 'already_offered',
        arrange: () => {
          localStorage.setItem(AUTO_SHOWN_KEY, 'true')
        }
      }
    ] as const)(
      'reports $exit once however often the offer re-runs',
      async ({ exit, arrange }) => {
        setAgentReady(true)
        Object.assign(consentStore, { accepted: false, isChecking: false })
        arrange()

        await loadEntryAndSetup()
        await rerunFlagGate()
        await flush()

        expect(await offerExited()).toHaveBeenCalledExactlyOnceWith({
          exit,
          stage: 'offer',
          retry_armed: false
        })
        expect(useAgentConsent().withConsent).not.toHaveBeenCalled()
        expect(await notOffered()).not.toHaveBeenCalled()
      }
    )

    it('reports a signed-out offer separately from an unresolved account', async () => {
      setAgentReady(true)
      Object.assign(consentStore, { accepted: false, isChecking: false })
      const { useCurrentUser } =
        await import('@/composables/auth/useCurrentUser')
      vi.mocked(useCurrentUser()).isLoggedIn = computed(() => false)

      await loadEntryAndSetup()
      await flush()

      expect(await offerExited()).toHaveBeenCalledExactlyOnceWith({
        exit: 'signed_out',
        stage: 'offer',
        retry_armed: false
      })
    })

    it('reports an account that went missing after the consent read succeeded', async () => {
      // `isLoggedIn` true with no resolved id is the API-key rail before its
      // user is known - the only way these two conditions come apart, and the
      // reason they are separate values rather than one.
      setAgentReady(true)
      Object.assign(consentStore, { accepted: false, isChecking: false })
      const { useCurrentUser } =
        await import('@/composables/auth/useCurrentUser')
      vi.mocked(useCurrentUser()).isLoggedIn = computed(() => true)
      let decide = (_: boolean) => {}
      startupDecision = new Promise<boolean>((resolve) => {
        decide = resolve
      })

      await loadEntryAndSetup()
      await flush()
      currentUser.value = null
      decide(true)
      await flush()

      expect(await offerExited()).toHaveBeenCalledExactlyOnceWith({
        exit: 'account_unresolved',
        stage: 'offer',
        retry_armed: false
      })
    })

    it('reports an offer refused because another attempt is still in flight', async () => {
      setAgentReady(true)
      Object.assign(consentStore, { accepted: false, isChecking: false })
      let finish = () => {}
      const pending = new Promise<void>((resolve) => {
        finish = resolve
      })
      vi.mocked(useAgentConsent().withConsent).mockImplementationOnce(
        async () => {
          await pending
        }
      )

      await loadEntryAndSetup()
      await vi.waitFor(() =>
        expect(useAgentConsent().withConsent).toHaveBeenCalledOnce()
      )
      await rerunFlagGate()
      await flush()

      expect(await offerExited()).toHaveBeenCalledExactlyOnceWith({
        exit: 'offer_in_flight',
        stage: 'offer',
        retry_armed: false
      })
      finish()
      await pending
    })

    it('reports an offer skipped because the card has already been on screen', async () => {
      setAgentReady(true)
      Object.assign(consentStore, { accepted: false, isChecking: false })

      await loadEntryAndSetup()
      openDialog(CONSENT_DIALOG_KEY)
      await flush()
      closeDialog(CONSENT_DIALOG_KEY)
      await rerunFlagGate()
      await flush()

      expect(await offerExited()).toHaveBeenCalledWith({
        exit: 'card_already_seen',
        stage: 'offer',
        retry_armed: false
      })
    })

    it.for([
      {
        exit: 'consent_already_accepted',
        stage: 'load',
        arrange: () => {
          vi.mocked(consentStore.load).mockResolvedValue(true)
        }
      },
      {
        exit: 'consent_read_failed',
        stage: 'load',
        arrange: () => {
          vi.mocked(consentStore.load).mockRejectedValue(new Error('offline'))
        }
      },
      {
        exit: 'startup_probe_failed',
        stage: 'startup',
        arrange: () => {
          const rejected = Promise.reject<boolean>(new Error('startup blew up'))
          // Marked handled here so the rejection is not unhandled during the
          // window before the extension attaches its own catch.
          rejected.catch(() => {})
          startupDecision = rejected
        }
      }
    ] as const)(
      'reports $exit at the $stage stage',
      async ({ exit, stage, arrange }) => {
        setAgentReady(true)
        Object.assign(consentStore, { accepted: false, isChecking: false })
        arrange()

        await loadEntryAndSetup()
        await flush()

        expect(await offerExited()).toHaveBeenCalledExactlyOnceWith({
          exit,
          stage,
          retry_armed: false
        })
      }
    )

    it('reports why an undecided boot was also ineligible', async () => {
      // `boot_undecided` is gated on eligibility, so this combination used to
      // forfeit the offer and report nothing at all.
      setAgentReady(true)
      Object.assign(consentStore, { accepted: false, isChecking: false })
      let decide = (_: boolean) => {}
      startupDecision = new Promise<boolean>((resolve) => {
        decide = resolve
      })

      await loadEntryAndSetup()
      await flush()
      Object.assign(consentStore, { isChecking: true })
      decide(false)
      await flush()

      expect(await notOffered()).not.toHaveBeenCalled()
      expect(await offerExited()).toHaveBeenCalledExactlyOnceWith({
        exit: 'consent_unresolved',
        stage: 'startup',
        retry_armed: false
      })
    })

    it('marks the exit that loses a held offer as still having a retry armed', async () => {
      // This is gc-17's silent loss, made visible: a dialog holds the offer,
      // the screen clears, and the retry's consent read fails. Before #18975
      // the offer was gone for the page load; after it the hold survives - and
      // either way the only telemetry was a first `dialog_open`, because the
      // reason is deduplicated per page load.
      setAgentReady(true)
      openDialog()
      Object.assign(consentStore, { accepted: false, isChecking: false })

      await loadEntryAndSetup()
      await flush()
      expect(await notOffered()).toHaveBeenCalledExactlyOnceWith({
        reason: 'dialog_open'
      })
      expect(await offerExited()).not.toHaveBeenCalled()

      vi.mocked(consentStore.load).mockRejectedValueOnce(new Error('offline'))
      closeDialog()
      await flush()
      await flush()

      expect(await notOffered()).toHaveBeenCalledOnce()
      expect(await offerExited()).toHaveBeenCalledExactlyOnceWith({
        exit: 'consent_read_failed',
        stage: 'load',
        retry_armed: true
      })
    })

    it('reports the same exit again when its retry state changes', async () => {
      setAgentReady(true)
      openDialog()
      Object.assign(consentStore, { accepted: false, isChecking: false })

      await loadEntryAndSetup()
      await flush()

      vi.mocked(consentStore.load).mockRejectedValueOnce(new Error('offline'))
      closeDialog()
      await flush()
      await flush()

      Object.assign(workspaceStore, { activeWorkspaceId: 'workspace-b' })
      Object.assign(consentStore, { identity: 'account-a/workspace-b' })
      await flush()
      await flush()

      vi.mocked(consentStore.load).mockRejectedValueOnce(new Error('offline'))
      Object.assign(workspaceStore, { activeWorkspaceId: 'workspace-c' })
      Object.assign(consentStore, { identity: 'account-a/workspace-c' })
      await flush()

      expect(await offerExited()).toHaveBeenCalledTimes(2)
      expect(await offerExited()).toHaveBeenNthCalledWith(1, {
        exit: 'consent_read_failed',
        stage: 'load',
        retry_armed: true
      })
      expect(await offerExited()).toHaveBeenNthCalledWith(2, {
        exit: 'consent_read_failed',
        stage: 'load',
        retry_armed: false
      })
    })

    it('reports nothing for an unflagged page load', async () => {
      // Not because the reporter is gated on the flag - it is not - but because
      // `loadConsentIfEligible` returns on an off flag before reaching any
      // reported exit. That is the whole mechanism keeping this event off the
      // population outside the rollout, so it is asserted rather than assumed.
      setAgentReady(false)
      Object.assign(consentStore, { accepted: false, isChecking: false })
      vi.mocked(consentStore.load).mockRejectedValue(new Error('offline'))

      await loadEntryAndSetup()
      await flush()

      expect(await offerExited()).not.toHaveBeenCalled()
      expect(consentStore.load).not.toHaveBeenCalled()
    })

    it('still reports why the offer ended when the flag goes off mid-flight', async () => {
      // The flag was on when the offer started, so this attempt is already
      // under way and its ending is real. A reporter gated on the current flag
      // value would hide exactly this case, which is why it is not.
      setAgentReady(true)
      Object.assign(consentStore, { accepted: false, isChecking: false })
      let fail = (_: Error) => {}
      vi.mocked(consentStore.load).mockReturnValueOnce(
        new Promise<boolean>((_, reject) => {
          fail = reject
        })
      )

      await loadEntryAndSetup()
      await vi.waitFor(() => expect(consentStore.load).toHaveBeenCalled())
      setAgentReady(false)
      await nextTick()
      await flush()
      fail(new Error('offline'))
      await flush()

      expect(agentStore.enabled).toBe(false)
      expect(await offerExited()).toHaveBeenCalledExactlyOnceWith({
        exit: 'consent_read_failed',
        stage: 'load',
        retry_armed: false
      })
    })
  })

  describe('after the user explicitly refused the consent card', () => {
    it('makes no automatic offer, and leaves the one-shot key unspent', async () => {
      setAgentReady(true)
      Object.assign(consentStore, { accepted: false, isChecking: false })
      useSettingStore().settingValues[AGENT_CONSENT_OFFER_DECLINED_SETTING_ID] =
        true

      await loadEntryAndSetup()
      const exited = await offerExited()
      await vi.waitFor(() =>
        expect(exited).toHaveBeenCalledExactlyOnceWith({
          exit: 'consent_declined',
          stage: 'startup',
          retry_armed: false
        })
      )

      expect(useAgentConsent().withConsent).not.toHaveBeenCalled()
      expect(localStorage.getItem(AUTO_SHOWN_KEY)).toBeNull()
    })

    it('reports retry_armed and makes no offer when a held offer is refused', async () => {
      setAgentReady(true)
      openDialog()
      Object.assign(consentStore, { accepted: false, isChecking: false })

      await loadEntryAndSetup()
      const held = await notOffered()
      await vi.waitFor(() =>
        expect(held).toHaveBeenCalledExactlyOnceWith({
          reason: 'dialog_open'
        })
      )

      useSettingStore().settingValues[AGENT_CONSENT_OFFER_DECLINED_SETTING_ID] =
        true
      closeDialog()
      const exited = await offerExited()
      await vi.waitFor(() =>
        expect(exited).toHaveBeenCalledExactlyOnceWith({
          exit: 'consent_declined',
          stage: 'startup',
          retry_armed: true
        })
      )

      expect(useAgentConsent().withConsent).not.toHaveBeenCalled()
      expect(localStorage.getItem(AUTO_SHOWN_KEY)).toBeNull()
    })

    it('does not suppress panel activation', async () => {
      setAgentReady(true)
      Object.assign(consentStore, { accepted: false, isChecking: false })
      useSettingStore().settingValues[AGENT_CONSENT_OFFER_DECLINED_SETTING_ID] =
        true
      agentStore.isOpen = false

      await loadEntryAndSetup()
      await vi.waitFor(() =>
        expect(agentStore.open).toHaveBeenCalledExactlyOnceWith('activation')
      )
    })
  })

  it('offers in the same session once the dialog that held it closes', async () => {
    setAgentReady(true)
    openDialog()
    Object.assign(consentStore, { accepted: false, isChecking: false })

    await loadEntryAndSetup()
    await nextTick()
    await flush()
    expect(useAgentConsent().withConsent).not.toHaveBeenCalled()

    closeDialog()
    await vi.waitFor(() =>
      expect(useAgentConsent().withConsent).toHaveBeenCalledOnce()
    )
    expect(localStorage.getItem(AUTO_SHOWN_KEY)).toBe('true')
  })

  it('keeps the held offer when the retry cannot be made, and offers on the next clear screen', async () => {
    setAgentReady(true)
    openDialog()
    Object.assign(consentStore, { accepted: false, isChecking: false })

    await loadEntryAndSetup()
    await flush()
    expect(await notOffered()).toHaveBeenCalledExactlyOnceWith({
      reason: 'dialog_open'
    })

    // The screen clears, but the retry's consent read fails - a cloud session
    // whose auth is still settling is the ordinary way that happens. The
    // release used to consume the hold before finding that out, which lost the
    // offer for the rest of the page load and emitted nothing to say so: the
    // reason is deduplicated per page load, so there is no second
    // `agent_consent_not_offered` either.
    vi.mocked(consentStore.load).mockRejectedValueOnce(new Error('offline'))
    closeDialog()
    await flush()
    await flush()
    expect(useAgentConsent().withConsent).not.toHaveBeenCalled()
    expect(await notOffered()).toHaveBeenCalledOnce()

    // A later dialog comes and goes and the read works this time. The offer is
    // still owed, so it lands.
    openDialog()
    await flush()
    closeDialog()
    await vi.waitFor(() =>
      expect(useAgentConsent().withConsent).toHaveBeenCalledOnce()
    )
    expect(localStorage.getItem(AUTO_SHOWN_KEY)).toBe('true')
  })

  it('keeps waiting when a tour ends while a dialog is still open', async () => {
    setAgentReady(true)
    activeTour.value = 'appMode'
    openDialog()
    Object.assign(consentStore, { accepted: false, isChecking: false })

    await loadEntryAndSetup()
    await nextTick()
    await flush()
    activeTour.value = null
    await flush()
    expect(useAgentConsent().withConsent).not.toHaveBeenCalled()

    closeDialog()
    await vi.waitFor(() =>
      expect(useAgentConsent().withConsent).toHaveBeenCalledOnce()
    )
  })

  it('withholds a card whose dialog opened while the offer was in flight, then re-offers', async () => {
    setAgentReady(true)
    Object.assign(consentStore, { accepted: false, isChecking: false })
    vi.mocked(useAgentConsent().withConsent).mockImplementationOnce(
      async (_trigger, _onAccept, hooks) => {
        openDialog()
        await flush()
        if (hooks?.canShow?.() === false) return
        hooks?.onShown?.()
      }
    )

    await loadEntryAndSetup()
    await vi.waitFor(() =>
      expect(useAgentConsent().withConsent).toHaveBeenCalledOnce()
    )
    await flush()
    expect(localStorage.getItem(AUTO_SHOWN_KEY)).toBe('false')
    expect(agentStore.open).not.toHaveBeenCalled()

    closeDialog()
    await vi.waitFor(() =>
      expect(useAgentConsent().withConsent).toHaveBeenCalledTimes(2)
    )
    expect(localStorage.getItem(AUTO_SHOWN_KEY)).toBe('true')
  })

  it('re-offers after a withheld in-flight offer settles on a clear screen', async () => {
    setAgentReady(true)
    Object.assign(consentStore, { accepted: false, isChecking: false })
    let settleOffer = () => {}
    const pendingOffer = new Promise<void>((resolve) => {
      settleOffer = resolve
    })
    vi.mocked(useAgentConsent().withConsent).mockImplementationOnce(
      async (_trigger, _onAccept, hooks) => {
        openDialog()
        await flush()
        if (hooks?.canShow?.() === false) await pendingOffer
      }
    )

    await loadEntryAndSetup()
    await vi.waitFor(() =>
      expect(useAgentConsent().withConsent).toHaveBeenCalledOnce()
    )

    closeDialog()
    await vi.waitFor(() =>
      expect(useAgentConsent().withConsent).toHaveBeenCalledOnce()
    )
    settleOffer()

    await vi.waitFor(() =>
      expect(useAgentConsent().withConsent).toHaveBeenCalledTimes(2)
    )
    expect(localStorage.getItem(AUTO_SHOWN_KEY)).toBe('true')
  })

  it('does not re-offer after the user declines a manually opened card', async () => {
    setAgentReady(true)
    Object.assign(consentStore, { accepted: false, isChecking: false })
    let decide = (_: boolean) => {}
    startupDecision = new Promise<boolean>((resolve) => {
      decide = resolve
    })

    await loadEntryAndSetup()
    openDialog(CONSENT_DIALOG_KEY)
    await flush()
    decide(true)
    await flush()
    closeDialog(CONSENT_DIALOG_KEY)
    await flush()

    expect(useAgentConsent().withConsent).not.toHaveBeenCalled()
    expect(localStorage.getItem(AUTO_SHOWN_KEY)).toBeNull()
  })

  it('skips the automatic offer for the session once the user has seen the card', async () => {
    setAgentReady(true)
    Object.assign(consentStore, { accepted: false, isChecking: false })
    let decide = (_: boolean) => {}
    startupDecision = new Promise<boolean>((resolve) => {
      decide = resolve
    })

    await loadEntryAndSetup()
    openDialog(CONSENT_DIALOG_KEY)
    await flush()
    closeDialog(CONSENT_DIALOG_KEY)
    decide(true)
    await flush()

    expect(useAgentConsent().withConsent).not.toHaveBeenCalled()
  })

  it('remembers a seen card per workspace across a switch away and back', async () => {
    setAgentReady(true)
    Object.assign(consentStore, { accepted: false, isChecking: false })
    let decide = (_: boolean) => {}
    startupDecision = new Promise<boolean>((resolve) => {
      decide = resolve
    })

    await loadEntryAndSetup()
    openDialog(CONSENT_DIALOG_KEY)
    await flush()
    closeDialog(CONSENT_DIALOG_KEY)
    decide(true)
    await flush()

    Object.assign(workspaceStore, { activeWorkspaceId: 'workspace-b' })
    Object.assign(consentStore, { identity: 'account-a/workspace-b/1' })
    await vi.waitFor(() =>
      expect(useAgentConsent().withConsent).toHaveBeenCalledOnce()
    )

    Object.assign(workspaceStore, { activeWorkspaceId: 'workspace-a' })
    Object.assign(consentStore, { identity: 'account-a/workspace-a/2' })
    await flush()
    await flush()

    expect(useAgentConsent().withConsent).toHaveBeenCalledOnce()
  })

  it('does not re-read consent on every dialog close while the read keeps failing', async () => {
    setAgentReady(true)
    Object.assign(consentStore, { accepted: false, isChecking: false })
    vi.mocked(consentStore.load).mockRejectedValue(new Error('offline'))

    await loadEntryAndSetup()
    await flush()
    const loadsAfterBoot = vi.mocked(consentStore.load).mock.calls.length
    for (let cycle = 0; cycle < 3; cycle++) {
      openDialog()
      await flush()
      closeDialog()
      await flush()
    }

    expect(consentStore.load).toHaveBeenCalledTimes(loadsAfterBoot)
  })

  it('stays silent when the account already accepted', async () => {
    setAgentReady(true)
    Object.assign(consentStore, { accepted: true, isChecking: false })
    vi.mocked(consentStore.load).mockResolvedValue(true)

    await loadEntryAndSetup()
    await flush()

    expect(useAgentConsent().withConsent).not.toHaveBeenCalled()
  })

  it.for([
    {
      outcome: 'succeeds',
      load: () => Promise.resolve(false),
      offers: 2,
      shown: 'true'
    },
    {
      outcome: 'fails',
      load: () => Promise.reject(new Error('offline')),
      offers: 1,
      shown: null
    }
  ])(
    'rechecks a missed account change once when the next consent load $outcome',
    async ({ load, offers, shown }) => {
      setAgentReady(true)
      Object.assign(consentStore, { accepted: false, isChecking: false })
      let finish = () => {}
      const pending = new Promise<void>((resolve) => {
        finish = resolve
      })
      vi.mocked(useAgentConsent().withConsent).mockReturnValueOnce(pending)

      await loadEntryAndSetup()
      await vi.waitFor(() =>
        expect(useAgentConsent().withConsent).toHaveBeenCalledOnce()
      )
      vi.mocked(consentStore.load).mockClear()
      currentUser.value = { id: 'account-b' }
      Object.assign(consentStore, { identity: 'account-b/workspace-a' })
      await vi.waitFor(() => expect(consentStore.load).toHaveBeenCalledOnce())
      expect(useAgentConsent().withConsent).toHaveBeenCalledOnce()

      vi.mocked(consentStore.load).mockImplementation(load)
      finish()
      await vi.waitFor(() => expect(consentStore.load).toHaveBeenCalledTimes(2))

      expect(useAgentConsent().withConsent).toHaveBeenCalledTimes(offers)
      expect(
        localStorage.getItem(
          'Comfy.AgentConsent.AutoShown.account-b.workspace-a'
        )
      ).toBe(shown)
    }
  )

  it.for([
    { userId: 'account-b', workspaceId: 'workspace-a' },
    { userId: 'account-a', workspaceId: 'workspace-b' }
  ])(
    'offers independently for $userId / $workspaceId',
    async ({ userId, workspaceId }) => {
      setAgentReady(true)
      Object.assign(consentStore, { accepted: false, isChecking: false })
      vi.mocked(useAgentConsent().withConsent).mockImplementationOnce(
        async (_trigger, _onAccept, hooks) => {
          hooks?.onShown?.()
          openDialog(CONSENT_DIALOG_KEY)
          await flush()
          closeDialog(CONSENT_DIALOG_KEY)
        }
      )

      await loadEntryAndSetup()
      await flush()
      expect(useAgentConsent().withConsent).toHaveBeenCalledOnce()

      currentUser.value = { id: userId }
      Object.assign(workspaceStore, { activeWorkspaceId: workspaceId })
      Object.assign(consentStore, { identity: `${userId}/${workspaceId}` })
      await vi.waitFor(() =>
        expect(useAgentConsent().withConsent).toHaveBeenCalledTimes(2)
      )

      currentUser.value = { id: 'account-a' }
      Object.assign(workspaceStore, { activeWorkspaceId: 'workspace-a' })
      Object.assign(consentStore, { identity: 'account-a/workspace-a' })
      await flush()

      expect(useAgentConsent().withConsent).toHaveBeenCalledTimes(2)
    }
  )

  it('withholds the automatic offer when storage cannot be written', async () => {
    setAgentReady(true)
    Object.assign(consentStore, { accepted: false, isChecking: false })
    agentStore.isOpen = false
    vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new Error('Storage unavailable')
    })

    await loadEntryAndSetup()
    await flush()

    expect(agentStore.isVisible).toBe(false)
    expect(useAgentConsent().withConsent).not.toHaveBeenCalled()
    expect(await notOffered()).toHaveBeenCalledExactlyOnceWith({
      reason: 'storage_unavailable'
    })
  })

  it('keeps the automatic opener bounded when storage cannot be read', async () => {
    setAgentReady(true)
    Object.assign(consentStore, { accepted: false, isChecking: false })
    agentStore.isOpen = false
    vi.spyOn(localStorage, 'getItem').mockImplementation(() => {
      throw new Error('Storage unavailable')
    })

    await loadEntryAndSetup()
    await flush()

    expect(agentStore.isVisible).toBe(false)
    expect(useAgentConsent().withConsent).not.toHaveBeenCalled()
  })

  it('stays silent when the saved consent cannot be read', async () => {
    setAgentReady(true)
    Object.assign(consentStore, { accepted: false, isChecking: false })
    vi.mocked(consentStore.load).mockRejectedValue(new Error('offline'))

    await loadEntryAndSetup()
    await flush()

    expect(useAgentConsent().withConsent).not.toHaveBeenCalled()
    expect(await notOffered()).not.toHaveBeenCalled()
  })

  it('forces the panel on in development even while the flag is false', async () => {
    vi.stubEnv('MODE', 'development')
    vi.stubEnv('VITE_AGENT_STANDALONE', 'true')
    setAgentReady(false)

    await loadEntryAndSetup()

    expect(agentStore.enabled).toBe(true)
    expect(consentStore.load).toHaveBeenCalledOnce()
  })

  it("leaves a development build off cloud to ComfyUI's agent", async () => {
    vi.stubEnv('MODE', 'development')
    vi.stubEnv('VITE_AGENT_STANDALONE', '')
    Object.assign(agentStore, { flagsSettled: false })

    await loadEntryAndSetup()

    expect(agentStore.enabled).toBe(false)
    expect(agentStore.gateSettled).toBe(false)
  })

  it('enables the panel once ComfyUI reports its agent ready', async () => {
    Object.assign(agentStore, {
      comfyAgent: { state: 'starting', reason: null }
    })

    await loadEntryAndSetup()
    expect(agentStore.enabled).toBe(false)

    Object.assign(agentStore, {
      comfyAgent: { state: 'ready', reason: null }
    })
    await nextTick()
    expect(agentStore.enabled).toBe(true)

    Object.assign(agentStore, {
      comfyAgent: { state: 'failed', reason: 'unknown' }
    })
    await nextTick()
    expect(agentStore.enabled).toBe(false)
  })

  it('leaves the panel disabled while the flag is undefined', async () => {
    await loadEntryAndSetup()
    expect(agentStore.enabled).toBe(false)
    expect(consentStore.load).not.toHaveBeenCalled()
  })

  it('registers the tab-activity tracker once at setup, not gated on the flag', async () => {
    await loadEntryAndSetup()
    expect(registerWorkflowTabActivityTracker).toHaveBeenCalledTimes(1)
  })

  it('projects consent into the panel visibility gate', async () => {
    await loadEntryAndSetup()
    expect(agentStore.consentAccepted).toBe(true)
  })

  it('reloads consent when the resolved account changes', async () => {
    setAgentReady(true)
    await loadEntryAndSetup()
    expect(consentStore.load).toHaveBeenCalledOnce()
    currentUser.value = { id: 'account-b' }
    await flush()
    expect(consentStore.load).toHaveBeenCalledTimes(2)
  })

  it('reloads consent when the same user changes workspace scope', async () => {
    setAgentReady(true)
    await loadEntryAndSetup()
    expect(consentStore.load).toHaveBeenCalledOnce()
    Object.assign(consentStore, { identity: 'account-a/workspace-b' })
    await flush()
    expect(consentStore.load).toHaveBeenCalledTimes(2)
  })

  it('stops node picking before a graph load regardless of consent', async () => {
    const { registerAgentPanelExtension } = await import('./agentPanel')
    registerAgentPanelExtension()
    const extension = mocks.capturedExtensions.find(
      (item) => item.name === 'Comfy.AgentPanel'
    )
    const canvasStore = useCanvasStore()
    canvasStore.isPickingNodes = true

    await extension!.beforeLoadGraph!({} as never)

    expect(canvasStore.isPickingNodes).toBe(false)
  })

  it('enables the panel when the flag turns true', async () => {
    await loadEntryAndSetup()
    setAgentReady(true)
    await nextTick()
    expect(agentStore.enabled).toBe(true)
  })

  it('settles the gate once the server feature flags land', async () => {
    Object.assign(agentStore, { flagsSettled: false })
    await loadEntryAndSetup()
    expect(agentStore.gateSettled).toBe(false)

    Object.assign(agentStore, { flagsSettled: true })
    await nextTick()

    expect(agentStore.gateSettled).toBe(true)
  })

  it('retries consent after a fresh feature push with the same agent state', async () => {
    setAgentReady(true)
    Object.assign(consentStore, { accepted: false, isChecking: false })
    await loadEntryAndSetup()
    vi.mocked(consentStore.load).mockClear()

    setAgentReady(true)
    await nextTick()

    expect(consentStore.load).toHaveBeenCalledOnce()
  })

  it('disables the panel without closing it when the flag flips back to false', async () => {
    await loadEntryAndSetup()
    setAgentReady(true)
    await nextTick()
    setAgentReady(false)
    await nextTick()

    expect(agentStore.enabled).toBe(false)
    expect(agentStore.close).not.toHaveBeenCalled()
    expect(agentStore.isOpen).toBe(true)
  })

  it('stops node picking when the flag is disabled', async () => {
    await loadEntryAndSetup()
    setAgentReady(true)
    await nextTick()
    const canvasStore = useCanvasStore()
    canvasStore.isPickingNodes = true

    setAgentReady(false)
    await nextTick()

    expect(canvasStore.isPickingNodes).toBe(false)
  })

  it('revalidates root and subgraph references while the panel is closed without changing canvas selection', async () => {
    const { registerAgentPanelExtension } = await import('./agentPanel')
    registerAgentPanelExtension()
    const extension = mocks.capturedExtensions.find(
      (item) => item.name === 'Comfy.AgentPanel'
    )
    const rootGraph = new LGraph()
    const rootNode = new LGraphNode('Renamed root')
    rootNode.id = toNodeId('shared')
    rootGraph.add(rootNode)
    const subgraph = createTestSubgraph({
      id: '12345678-1234-1234-1234-123456789abc'
    })
    const subgraphNode = new LGraphNode('Renamed subgraph')
    subgraphNode.id = toNodeId('shared')
    subgraph.add(subgraphNode)
    rootGraph.subgraphs.set(subgraph.id, subgraph)
    const composer = useAgentComposerStore()
    const workflow = workflowStore.activeWorkflow
    if (!workflow) throw new Error('expected an active workflow')
    composer.setNodeScope(workflow.instanceId)
    composer.setNodes([
      { id: 'shared', title: 'Old root' },
      {
        id: 'shared',
        locatorId: createNodeLocatorId(subgraph.id, subgraphNode.id),
        title: 'Old subgraph'
      },
      { id: 'missing', title: 'Missing' }
    ])
    agentStore.isOpen = false
    const canvasStore = useCanvasStore()
    canvasStore.isPickingNodes = false
    const canvas = createTestCanvas(
      rootGraph,
      createMockCanvasRenderingContext2D()
    )
    onTestFinished(() => canvas.unbindEvents())
    canvasStore.canvas = canvas
    canvas.select(rootNode)

    await extension!.afterLoadGraph!(fromPartial({ rootGraph, canvas }))

    expect(composer.nodes).toEqual([
      { id: 'shared', title: 'Renamed root' },
      {
        id: 'shared',
        locatorId: '12345678-1234-1234-1234-123456789abc:shared',
        title: 'Renamed subgraph'
      }
    ])
    expect([...canvas.selectedItems]).toEqual([rootNode])
    expect(canvasStore.isPickingNodes).toBe(false)
  })

  it('does not revalidate references for another workflow instance', async () => {
    const { registerAgentPanelExtension } = await import('./agentPanel')
    registerAgentPanelExtension()
    const extension = mocks.capturedExtensions.find(
      (item) => item.name === 'Comfy.AgentPanel'
    )
    const composer = useAgentComposerStore()
    composer.setNodeScope('another-workflow-instance')
    composer.setNodes([{ id: '12', title: 'Original title' }])
    const graph = new LGraph()
    const node = new LGraphNode('Replacement title')
    node.id = toNodeId(12)
    graph.add(node)

    await extension!.afterLoadGraph!(fromPartial({ rootGraph: graph }))

    expect(composer.nodes).toEqual([{ id: '12', title: 'Original title' }])
  })

  describe('an accept the sign-in reload interrupted', () => {
    const PENDING_KEY = 'Comfy.AgentPanel.PendingSignInAccept'
    const resume = () => vi.mocked(useAgentConsent().resumeAcceptAfterReload)
    const storePending = (savedAt = Date.now()) =>
      sessionStorage.setItem(
        PENDING_KEY,
        JSON.stringify({ draft: 'make it blue', savedAt })
      )

    beforeEach(() => {
      sessionStorage.clear()
      storePending()
      setAgentReady(true)
    })

    afterEach(() => {
      useAgentConsentIntroductionStore().isContinuingSignIn = false
      sessionStorage.removeItem(PENDING_KEY)
    })

    it('is finished before consent is read', async () => {
      let finishResume = () => {}
      resume().mockImplementationOnce(
        () => new Promise<void>((resolve) => (finishResume = resolve))
      )

      await loadEntryAndSetup()
      Object.assign(consentStore, { identity: 'account-a/workspace-b' })
      await nextTick()
      expect(resume()).toHaveBeenCalledExactlyOnceWith('make it blue')
      expect(sessionStorage.getItem(PENDING_KEY)).toBeNull()
      expect(consentStore.load).not.toHaveBeenCalled()

      finishResume()
      await vi.waitFor(() => expect(consentStore.load).toHaveBeenCalledOnce())
      expect(resume()).toHaveBeenCalledOnce()
    })

    it('is resumed before the Agent is ready', async () => {
      setAgentReady(false)

      await loadEntryAndSetup()

      expect(resume()).toHaveBeenCalledOnce()
    })

    it('is dropped on sign-out before the Agent is ready', async () => {
      setAgentReady(false)
      currentUser.value = null

      await loadEntryAndSetup()

      expect(resume()).not.toHaveBeenCalled()
      expect(sessionStorage.getItem(PENDING_KEY)).toBeNull()
    })

    it('waits for the signed-in account to resolve', async () => {
      vi.mocked(useCurrentUser()).isLoggedIn = computed(() => true)
      currentUser.value = null

      await loadEntryAndSetup()

      expect(resume()).not.toHaveBeenCalled()
      expect(sessionStorage.getItem(PENDING_KEY)).not.toBeNull()

      currentUser.value = { id: 'account-a' }
      await nextTick()

      expect(resume()).toHaveBeenCalledOnce()
    })

    it('waits for a workspace switch to finish', async () => {
      Object.assign(workspaceStore, { isSwitching: true })
      Object.assign(consentStore, { identity: null })

      await loadEntryAndSetup()

      expect(resume()).not.toHaveBeenCalled()
      expect(consentStore.load).not.toHaveBeenCalled()
      expect(sessionStorage.getItem(PENDING_KEY)).not.toBeNull()

      Object.assign(workspaceStore, { isSwitching: false })
      Object.assign(consentStore, { identity: 'account-a/workspace-a' })
      await nextTick()

      expect(resume()).toHaveBeenCalledOnce()
    })

    it('is kept while auth has not settled on signed out', async () => {
      currentUser.value = null
      isAuthInitialized.value = false

      await loadEntryAndSetup()

      expect(resume()).not.toHaveBeenCalled()
      expect(sessionStorage.getItem(PENDING_KEY)).not.toBeNull()
    })

    it('is only looked at when the page starts, so one written in this page waits for the reload', async () => {
      currentUser.value = null
      await loadEntryAndSetup()
      expect(sessionStorage.getItem(PENDING_KEY)).toBeNull()

      storePending()
      currentUser.value = { id: 'account-a' }
      await nextTick()
      Object.assign(consentStore, { identity: 'account-a/workspace-b' })
      await nextTick()

      expect(resume()).not.toHaveBeenCalled()
      expect(sessionStorage.getItem(PENDING_KEY)).not.toBeNull()
    })

    it('drops it when another account takes over during the switch wait, through the real resume', async () => {
      resume().mockImplementation(realResumeAcceptAfterReload)
      vi.mocked(consentStore.ensureScope).mockResolvedValue(
        'account-b/workspace-a'
      )
      vi.mocked(consentStore.accept).mockResolvedValue(true)
      Object.assign(workspaceStore, { isSwitching: true })
      Object.assign(consentStore, { identity: null })

      await loadEntryAndSetup()
      currentUser.value = { id: 'account-b' }
      await nextTick()
      Object.assign(workspaceStore, { isSwitching: false })
      Object.assign(consentStore, { identity: 'account-b/workspace-a' })
      await nextTick()
      await vi.waitFor(() => expect(consentStore.load).toHaveBeenCalled())

      expect(resume()).not.toHaveBeenCalled()
      expect(consentStore.accept).not.toHaveBeenCalled()
      expect(sessionStorage.getItem(PENDING_KEY)).toBeNull()
    })

    it('ignores and drops one older than ten minutes', async () => {
      storePending(Date.now() - 11 * 60 * 1000)

      await loadEntryAndSetup()

      expect(resume()).not.toHaveBeenCalled()
      expect(sessionStorage.getItem(PENDING_KEY)).toBeNull()
    })
  })

  it('does not self-register when its module is imported', () => {
    expect(importRegistrationCount).toBe(0)
  })

  it('registers on a later call after a failed registration', () => {
    expect(failedRegistrationError).toBeInstanceOf(Error)
    expect(registrationsAfterRetry).toBe(1)
  })
})
