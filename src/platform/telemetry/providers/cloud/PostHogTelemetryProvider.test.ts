import type {
  BillingTelemetryEvent,
  CheckoutJourneyTelemetryEvent,
} from '@comfyorg/account-core/billing'
import type { SsoTelemetryEvent } from '@comfyorg/account-core/telemetry'
import type {
  BootstrapCompleteMetadata,
  CustomDeploymentTelemetryEvent,
  McpSettingsTelemetryEvent,
  ProjectsTelemetryEvent,
  OnboardingTourStage,
  RunButtonProperties,
  RunOnCloudTelemetryEvent,
} from '@comfyorg/telemetry/types'
import { TelemetryEvents } from '@comfyorg/telemetry/types'
import type { CaptureResult, PostHog } from 'posthog-js'
import { afterEach, assert, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Ref } from 'vue'
import { computed, nextTick, ref } from 'vue'

import { useCurrentUser } from '@/platform/auth/composables/useCurrentUser'
import type { SubscriptionInfo } from '@/platform/billing/composables/types'
import { useBillingContext } from '@/platform/billing/composables/useBillingContext'
import { useRemoteConfigStore } from '@/platform/remoteConfig/remoteConfigStore'

const hoisted = vi.hoisted(() => {
  const mockCapture = vi.fn()
  const mockHasOptedOutCapturing = vi.fn(() => false)
  const mockInit = vi.fn<PostHog['init']>()
  const mockIdentify = vi.fn()
  const mockPeopleSet = vi.fn()
  const mockPeopleSetOnce = vi.fn()
  const mockRegister = vi.fn<PostHog['register']>()
  const mockGetProperty = vi.fn<(name: string) => unknown>()
  const mockUnregister = vi.fn<PostHog['unregister']>()
  const mockPosthogReset = vi.fn()
  const executionContext = {
    is_template: true,
    workflow_name: 'image_qwen_image_edit_2509',
    template_source: 'comfy',
    template_category: 'image',
    custom_node_count: 2,
    api_node_count: 1,
    toolkit_node_count: 1,
    subgraph_count: 0,
    total_node_count: 4,
    has_api_nodes: true,
    api_node_names: ['OpenAIImageNode'],
    has_toolkit_nodes: true,
    toolkit_node_names: ['LoadImage'],
  }
  const refs = {
    tier: null as unknown as Ref<SubscriptionInfo['tier']>,
  }

  return {
    mockCapture,
    mockHasOptedOutCapturing,
    mockInit,
    mockIdentify,
    mockPeopleSet,
    mockPeopleSetOnce,
    mockRegister,
    mockGetProperty,
    mockUnregister,
    mockPosthogReset,
    executionContext,
    agentPanelOpen: false,
    refs,
    mockPosthog: {
      default: {
        init: mockInit,
        capture: mockCapture,
        has_opted_out_capturing: mockHasOptedOutCapturing,
        identify: mockIdentify,
        register: mockRegister,
        get_property: mockGetProperty,
        unregister: mockUnregister,
        people: { set: mockPeopleSet, set_once: mockPeopleSetOnce },
        reset: mockPosthogReset,
      },
    },
  }
})

vi.mock(import('@/platform/auth/composables/useCurrentUser'))

vi.mock<unknown>(import('posthog-js'), () => hoisted.mockPosthog)

vi.mock(import('@/platform/telemetry/utils/getExecutionContext'), () => ({
  getExecutionContext: () => hoisted.executionContext,
}))

vi.mock(import('@/platform/telemetry/utils/getAgentPanelOpen'), () => ({
  getAgentPanelOpen: () => hoisted.agentPanelOpen,
}))

vi.mock(import('@/platform/billing/composables/useBillingContext'))

import { PostHogTelemetryProvider } from './PostHogTelemetryProvider'

/** A complete run-button payload; override only what a test cares about. */
function runButtonProperties(
  overrides: Partial<RunButtonProperties> = {},
): RunButtonProperties {
  return {
    subscribe_to_run: false,
    workflow_type: 'template',
    workflow_name: 'image_qwen_image_edit_2509',
    custom_node_count: 2,
    total_node_count: 4,
    subgraph_count: 0,
    has_api_nodes: true,
    api_node_names: ['OpenAIImageNode'],
    has_toolkit_nodes: true,
    toolkit_node_names: ['LoadImage'],
    trigger_source: 'keybinding',
    view_mode: 'graph',
    is_app_mode: false,
    dock_state: 'docked',
    agent_panel_open: false,
    ...overrides,
  }
}

function createProvider(
  config: Partial<typeof window.__CONFIG__> = {},
): PostHogTelemetryProvider {
  const original = window.__CONFIG__
  window.__CONFIG__ = { ...original, ...config }
  const provider = new PostHogTelemetryProvider()
  window.__CONFIG__ = original
  return provider
}

function runBeforeSend(event: CaptureResult | null): CaptureResult | null {
  const config = hoisted.mockInit.mock.calls[0][1]
  assert.exists(config?.before_send)
  const { before_send } = config
  const chain = Array.isArray(before_send) ? before_send : [before_send]
  return chain.reduce((acc, fn) => fn(acc), event)
}

function mockPostHogPersistence(initial: Record<string, unknown> = {}) {
  const persisted = new Map(Object.entries(initial))
  hoisted.mockRegister.mockImplementation((props) => {
    Object.entries(props).forEach(([key, value]) => persisted.set(key, value))
  })
  hoisted.mockGetProperty.mockImplementation((key) => persisted.get(key))
  hoisted.mockUnregister.mockImplementation((key) => {
    persisted.delete(key)
  })
  hoisted.mockPosthogReset.mockImplementation(() => persisted.clear())
  return persisted
}

function setLocation(search: string): void {
  window.history.replaceState({}, '', `/${search}`)
}

function surveyIds(count: number): string[] {
  return Array.from({ length: count }, (_, index) => `survey-${index}`)
}

function trackSurveys(provider: PostHogTelemetryProvider, ids: string[]): void {
  ids.forEach((surveyId) => provider.trackInAppSurvey('shown', { surveyId }))
}

describe('PostHogTelemetryProvider', () => {
  beforeEach(() => {
    hoisted.refs.tier = ref<SubscriptionInfo['tier']>(null)
    const billing = useBillingContext()
    billing.tier = computed(() => hoisted.refs.tier.value)
    vi.mocked(useBillingContext).mockReturnValue(billing)
    window.__CONFIG__ = {
      posthog_project_token: 'phc_test_token',
    }
  })

  afterEach(() => {
    setLocation('')
  })

  it.for([
    { outcome: 'opened', workspace_id: 'workspace-1' },
    { outcome: 'not_found', workspace_id: 'workspace-1' },
    { outcome: 'error', workspace_id: null },
    {
      outcome: 'out_of_sync',
      reason: 'content_mismatch',
      workspace_id: 'workspace-1',
    },
  ] as const)(
    'records the workflow-id link result $outcome with no workflow name, path or id',
    async (metadata) => {
      const provider = createProvider()
      await vi.dynamicImportSettled()

      provider.trackWorkflowLinkOpened(metadata)

      expect(hoisted.mockCapture).toHaveBeenCalledExactlyOnceWith(
        'app:workflow_link_opened',
        metadata,
      )
    },
  )

  describe('initialization', () => {
    it('disables itself when posthog_project_token is not provided', async () => {
      const provider = createProvider({ posthog_project_token: undefined })
      await vi.dynamicImportSettled()

      provider.trackSignupOpened()

      expect(hoisted.mockCapture).not.toHaveBeenCalled()
    })

    it('calls posthog.init with the token and default config', async () => {
      createProvider()
      await vi.dynamicImportSettled()

      expect(hoisted.mockInit).toHaveBeenCalledWith(
        'phc_test_token',
        expect.objectContaining({
          api_host: 'https://t.comfy.org',
          ui_host: 'https://us.posthog.com',
          autocapture: false,
          capture_pageview: 'history_change',
          capture_pageleave: false,
          persistence: 'localStorage+cookie',
        }),
      )
    })

    it('applies posthog_config overrides from remote config', async () => {
      useRemoteConfigStore().acceptConfig(
        {
          posthog_project_token: 'phc_test_token',
          posthog_config: {
            debug: true,
            api_host: 'https://custom.host.com',
          },
        },
        false,
      )
      createProvider()
      await vi.dynamicImportSettled()

      expect(hoisted.mockInit).toHaveBeenCalledWith(
        'phc_test_token',
        expect.objectContaining({
          debug: true,
          api_host: 'https://custom.host.com',
        }),
      )
    })

    it("lets the server's person_profiles win over the client default", async () => {
      useRemoteConfigStore().acceptConfig(
        {
          posthog_project_token: 'phc_test_token',
          posthog_config: { person_profiles: 'always' },
        },
        false,
      )
      createProvider()
      await vi.dynamicImportSettled()

      expect(hoisted.mockInit).toHaveBeenCalledWith(
        'phc_test_token',
        expect.objectContaining({ person_profiles: 'always' }),
      )
    })

    it('defaults person_profiles to identified_only when the server omits it', async () => {
      createProvider()
      await vi.dynamicImportSettled()

      expect(hoisted.mockInit).toHaveBeenCalledWith(
        'phc_test_token',
        expect.objectContaining({ person_profiles: 'identified_only' }),
      )
    })

    it('registers onUserResolved callback after init', async () => {
      createProvider()
      await vi.dynamicImportSettled()

      expect(useCurrentUser().onUserResolved).toHaveBeenCalledOnce()
    })

    it('identifies user without setting first_auth_at when onUserResolved fires', async () => {
      createProvider()
      await vi.dynamicImportSettled()

      const callback = vi.mocked(useCurrentUser().onUserResolved).mock
        .calls[0][0]
      callback({ id: 'user-123' })

      expect(hoisted.mockIdentify).toHaveBeenCalledWith('user-123')
    })

    function tierPropertySets(): unknown[] {
      return hoisted.mockPeopleSet.mock.calls
        .map(([props]) => props)
        .filter((props) => props && 'subscription_tier' in props)
    }

    it('sets subscription_tier reactively when the facade tier resolves', async () => {
      createProvider()
      await vi.dynamicImportSettled()

      const onResolved = vi.mocked(useCurrentUser().onUserResolved).mock
        .calls[0][0]
      onResolved({ id: 'user-123' })

      // Unresolved tier (null) does not set the property
      expect(tierPropertySets()).toHaveLength(0)

      hoisted.refs.tier.value = 'PRO'
      await nextTick()
      expect(hoisted.mockPeopleSet).toHaveBeenCalledWith({
        subscription_tier: 'PRO',
      })

      hoisted.refs.tier.value = null
      await nextTick()
      expect(tierPropertySets()).toHaveLength(1)
    })

    it('keeps a single tier watcher across repeated user resolutions', async () => {
      createProvider()
      await vi.dynamicImportSettled()

      const onResolved = vi.mocked(useCurrentUser().onUserResolved).mock
        .calls[0][0]
      onResolved({ id: 'user-1' })
      onResolved({ id: 'user-1' })
      onResolved({ id: 'user-2' })

      hoisted.refs.tier.value = 'PRO'
      await nextTick()

      expect(tierPropertySets()).toHaveLength(1)
    })
  })

  describe('platform axes and frontend build', () => {
    afterEach(() => {
      delete window.__comfyDesktop2
    })

    it('stamps client=web and deployment=cloud on events in a plain browser', async () => {
      createProvider()
      await vi.dynamicImportSettled()

      const result = runBeforeSend({
        uuid: 'test',
        event: 'test',
        properties: {},
      })
      assert.exists(result)

      expect(result.properties).toMatchObject({
        client: 'web',
        deployment: 'cloud',
        frontend_version: __COMFYUI_FRONTEND_VERSION__,
        frontend_commit: __COMFYUI_FRONTEND_COMMIT__,
      })
    })

    it('stamps client=desktop when the desktop preload bridge is present', async () => {
      window.__comfyDesktop2 = {
        isRemote: () => false,
        Telemetry: { capture: vi.fn() },
      }
      createProvider()
      await vi.dynamicImportSettled()

      const result = runBeforeSend({
        uuid: 'test',
        event: 'test',
        properties: {},
      })
      assert.exists(result)

      expect(result.properties).toMatchObject({
        client: 'desktop',
        deployment: 'cloud',
        frontend_version: __COMFYUI_FRONTEND_VERSION__,
        frontend_commit: __COMFYUI_FRONTEND_COMMIT__,
      })
    })
  })

  describe('desktop entry capture', () => {
    it('does not register desktop props when utm_source is absent', async () => {
      setLocation('')
      createProvider()
      await vi.dynamicImportSettled()

      expect(hoisted.mockRegister).not.toHaveBeenCalled()
    })

    it('does not register desktop props when utm_source is not comfy.desktop', async () => {
      setLocation('?utm_source=google&desktop_device_id=should-be-ignored')
      createProvider()
      await vi.dynamicImportSettled()

      expect(hoisted.mockRegister).not.toHaveBeenCalled()
    })

    it('registers source_app and desktop_device_id when arriving from desktop', async () => {
      setLocation(
        '?utm_source=comfy.desktop&utm_medium=app_feature&desktop_device_id=device-abc',
      )
      createProvider()
      await vi.dynamicImportSettled()

      expect(hoisted.mockRegister).toHaveBeenCalledWith({
        source_app: 'desktop',
        desktop_device_id: 'device-abc',
      })
    })

    it('registers source_app alone when desktop_device_id is missing', async () => {
      setLocation('?utm_source=comfy.desktop')
      createProvider()
      await vi.dynamicImportSettled()

      expect(hoisted.mockRegister).toHaveBeenCalledWith({
        source_app: 'desktop',
      })
    })

    it('attributes queued events to the new desktop entry instead of an old device', async () => {
      const persisted = mockPostHogPersistence({
        source_app: 'desktop',
        desktop_device_id: 'old-device',
      })
      const persistedAtCapture: Record<string, unknown>[] = []
      hoisted.mockCapture.mockImplementation(() => {
        persistedAtCapture.push(Object.fromEntries(persisted))
      })
      setLocation('?utm_source=comfy.desktop&desktop_device_id=new-device')
      const provider = createProvider()
      provider.trackSignupOpened()
      await vi.dynamicImportSettled()

      expect(persistedAtCapture).toEqual([
        { source_app: 'desktop', desktop_device_id: 'new-device' },
      ])
    })

    it('persists desktop props to the person on identify so backend events inherit them', async () => {
      setLocation('?utm_source=comfy.desktop&desktop_device_id=device-xyz')
      createProvider()
      await vi.dynamicImportSettled()

      const callback = vi.mocked(useCurrentUser().onUserResolved).mock
        .calls[0][0]
      callback({ id: 'user-456' })

      const setCall = hoisted.mockPeopleSet.mock.calls.find(
        ([props]) => props && 'desktop_device_id' in props,
      )
      expect(setCall?.[0]).toEqual(
        expect.objectContaining({
          source_app: 'desktop',
          desktop_device_id: 'device-xyz',
          last_seen_via_desktop: expect.any(String),
        }),
      )
      expect(hoisted.mockPeopleSetOnce).toHaveBeenCalledWith(
        expect.objectContaining({ first_seen_via_desktop: expect.any(String) }),
      )
    })

    it('keeps saved referral props on events without writing Desktop attribution to a new person profile', async () => {
      const persisted = mockPostHogPersistence({
        source_app: 'desktop',
        desktop_device_id: 'previous-device',
      })
      const events: Array<CaptureResult | null> = []
      hoisted.mockCapture.mockImplementation((event: string) => {
        events.push(
          runBeforeSend({
            uuid: 'saved-referral-event',
            event,
            properties: Object.fromEntries(persisted),
          }),
        )
      })
      setLocation('')
      const provider = createProvider()
      await vi.dynamicImportSettled()

      const callback = vi.mocked(useCurrentUser().onUserResolved).mock
        .calls[0][0]
      callback({ id: 'different-user' })
      provider.trackSignupOpened()

      expect(hoisted.mockIdentify).toHaveBeenCalledWith('different-user')
      expect(Object.fromEntries(persisted)).toEqual({
        source_app: 'desktop',
        desktop_device_id: 'previous-device',
      })
      expect(events).toEqual([
        {
          uuid: 'saved-referral-event',
          event: TelemetryEvents.USER_SIGN_UP_OPENED,
          properties: {
            source_app: 'desktop',
            desktop_device_id: 'previous-device',
            client: 'web',
            deployment: 'cloud',
            frontend_version: __COMFYUI_FRONTEND_VERSION__,
            frontend_commit: __COMFYUI_FRONTEND_COMMIT__,
          },
        },
      ])
      expect(hoisted.mockPeopleSet).not.toHaveBeenCalled()
      expect(hoisted.mockPeopleSetOnce).not.toHaveBeenCalled()
    })

    it('attributes a fresh Desktop visit to the account signed in after logout on the same page', async () => {
      const persisted = mockPostHogPersistence()
      setLocation('?utm_source=comfy.desktop&desktop_device_id=device-xyz')
      createProvider()
      await vi.dynamicImportSettled()

      const resolved = vi.mocked(useCurrentUser().onUserResolved).mock
        .calls[0][0]
      const logout = vi.mocked(useCurrentUser().onUserLogout).mock.calls[0][0]
      resolved({ id: 'first-user' })
      expect(hoisted.mockPeopleSet).toHaveBeenCalledWith(
        expect.objectContaining({ desktop_device_id: 'device-xyz' }),
      )
      expect(hoisted.mockPeopleSetOnce).toHaveBeenCalledOnce()
      hoisted.mockPeopleSet.mockClear()
      hoisted.mockPeopleSetOnce.mockClear()

      logout()
      resolved({ id: 'next-user' })

      expect(hoisted.mockIdentify).toHaveBeenLastCalledWith('next-user')
      expect(Object.fromEntries(persisted)).toEqual({
        source_app: 'desktop',
        desktop_device_id: 'device-xyz',
      })
      expect(hoisted.mockPeopleSet).toHaveBeenCalledWith(
        expect.objectContaining({
          source_app: 'desktop',
          desktop_device_id: 'device-xyz',
          last_seen_via_desktop: expect.any(String),
        }),
      )
      expect(hoisted.mockPeopleSetOnce).toHaveBeenCalledWith({
        first_seen_via_desktop: expect.any(String),
      })
    })

    it('does not touch the person profile on identify for non-desktop visitors', async () => {
      setLocation('')
      createProvider()
      await vi.dynamicImportSettled()

      const callback = vi.mocked(useCurrentUser().onUserResolved).mock
        .calls[0][0]
      callback({ id: 'user-789' })

      const desktopSetCall = hoisted.mockPeopleSet.mock.calls.find(
        ([props]) =>
          props &&
          ('desktop_device_id' in props || 'last_seen_via_desktop' in props),
      )
      expect(desktopSetCall).toBeUndefined()
      expect(hoisted.mockPeopleSetOnce).not.toHaveBeenCalled()
    })
  })

  describe('event tracking', () => {
    it('bounds events queued before PostHog initializes', async () => {
      const provider = createProvider()
      const ids = surveyIds(102)

      trackSurveys(provider, ids)
      await vi.dynamicImportSettled()

      expect(hoisted.mockCapture).toHaveBeenCalledTimes(100)
      expect(
        hoisted.mockCapture.mock.calls.map(
          ([, properties]) => properties?.$survey_id,
        ),
      ).toEqual(ids.slice(0, 100))
      expect(console.warn).toHaveBeenCalledOnce()
      expect(console.warn).toHaveBeenCalledWith(
        'PostHog pre-initialization event queue is full; dropping events',
      )
    })

    it('captures events after initialization', async () => {
      const provider = createProvider()
      await vi.dynamicImportSettled()

      provider.trackSignupOpened()

      expect(hoisted.mockCapture).toHaveBeenCalledWith(
        TelemetryEvents.USER_SIGN_UP_OPENED,
        {},
      )
    })

    it('captures in-app survey events in the shape PostHog surveys read', async () => {
      const provider = createProvider()
      await vi.dynamicImportSettled()

      provider.trackInAppSurvey('shown', { surveyId: 'survey-1' })
      provider.trackInAppSurvey('sent', {
        surveyId: 'survey-1',
        responses: { 'question-1': 'Too expensive' },
        properties: { outcome: 'keep_plan' },
      })
      provider.trackInAppSurvey('dismissed', {
        surveyId: 'survey-1',
        properties: { outcome: 'closed' },
      })

      expect(hoisted.mockCapture.mock.calls).toEqual([
        ['survey shown', { $survey_id: 'survey-1' }],
        [
          'survey sent',
          {
            $survey_id: 'survey-1',
            '$survey_response_question-1': 'Too expensive',
            outcome: 'keep_plan',
          },
        ],
        ['survey dismissed', { $survey_id: 'survey-1', outcome: 'closed' }],
      ])
    })

    it('captures auth events with metadata', async () => {
      const provider = createProvider()
      await vi.dynamicImportSettled()

      provider.trackAuth({ method: 'google', share_id: 'share-1' })

      expect(hoisted.mockCapture).toHaveBeenCalledWith(
        TelemetryEvents.USER_AUTH_COMPLETED,
        { method: 'google', share_id: 'share-1' },
      )
    })

    it.for(['cloud', 'hub'])(
      'links the %s signup assignment to the account on auth completion',
      async (arm) => {
        const assignment = {
          pilot_id: 'seedance',
          pilot_assignment_id: '9c40b0a2-4054-49e4-8cae-83015af32d12',
          pilot_arm: arm,
          pilot_device: 'Mobile',
          pilot_qa: '1',
        }
        setLocation(
          `cloud/signup?${new URLSearchParams(assignment)}&extra=ignored`,
        )
        const provider = createProvider()
        await vi.dynamicImportSettled()

        provider.trackAuth({ method: 'email', user_id: 'new-user' })

        expect(hoisted.mockCapture).toHaveBeenCalledWith(
          TelemetryEvents.USER_AUTH_COMPLETED,
          { method: 'email', user_id: 'new-user', ...assignment },
        )
      },
    )

    it('captures the agent activation funnel events with metadata', async () => {
      const provider = createProvider()
      await vi.dynamicImportSettled()

      provider.trackAgentConsentShown({ trigger: 'first_load' })
      provider.trackAgentConsentResolved({
        decision: 'dismissed',
        save_error_shown: true,
      })
      provider.trackAgentOnboardingShown()
      provider.trackAgentOnboardingStep({
        step: 3,
        card: 'history',
        total: 3,
        action: 'finish',
      })

      expect(hoisted.mockCapture.mock.calls).toEqual([
        [TelemetryEvents.AGENT_CONSENT_SHOWN, { trigger: 'first_load' }],
        [
          TelemetryEvents.AGENT_CONSENT_RESOLVED,
          { decision: 'dismissed', save_error_shown: true },
        ],
        [TelemetryEvents.AGENT_ONBOARDING_SHOWN, {}],
        [
          TelemetryEvents.AGENT_ONBOARDING_STEP,
          { step: 3, card: 'history', total: 3, action: 'finish' },
        ],
      ])
    })

    it('captures the new-tab start screen events', async () => {
      const provider = createProvider()
      await vi.dynamicImportSettled()

      const context = { has_recents: false }
      provider.trackNewTabScreenShown({ ...context, is_return: false })
      provider.trackNewTabAction({
        action: 'search_result',
        section: 'templates',
        position: 2,
        ...context,
      })

      expect(hoisted.mockCapture.mock.calls).toEqual([
        [
          TelemetryEvents.NEW_TAB_SCREEN_SHOWN,
          { ...context, is_return: false },
        ],
        [
          TelemetryEvents.NEW_TAB_ACTION,
          {
            action: 'search_result',
            section: 'templates',
            position: 2,
            ...context,
          },
        ],
      ])
    })

    it('captures the agent message with its thread, workflow and origin', async () => {
      const provider = createProvider()
      await vi.dynamicImportSettled()

      provider.trackAgentMessageSent({
        attachment_count: 1,
        node_tag_count: 2,
        skill_count: 1,
        thread_id: 'thread-1',
        workflow_id: 'workflow-1',
        client_message_id: 'client-message-1',
        input_method: 'suggestion',
        starter_prompt_id: 'slot_2',
        starter_prompt_click_id: 'click-1',
        canvas_stale_cause: null,
        canvas_node_count: null,
        canvas_live_node_count: null,
        canvas_cleared_since_last_send: false,
      })

      expect(hoisted.mockCapture).toHaveBeenCalledWith(
        TelemetryEvents.AGENT_MESSAGE_SENT,
        {
          attachment_count: 1,
          node_tag_count: 2,
          skill_count: 1,
          thread_id: 'thread-1',
          workflow_id: 'workflow-1',
          client_message_id: 'client-message-1',
          input_method: 'suggestion',
          starter_prompt_id: 'slot_2',
          starter_prompt_click_id: 'click-1',
          canvas_stale_cause: null,
          canvas_node_count: null,
          canvas_live_node_count: null,
          canvas_cleared_since_last_send: false,
        },
      )
    })

    it('captures a starter prompt click with its slot identity', async () => {
      const provider = createProvider()
      await vi.dynamicImportSettled()

      provider.trackAgentStarterPromptClicked({
        prompt_id: 'slot_3',
        prompt_index: 2,
        prompt_count: 5,
        visible_prompt_count: 5,
        prompt_text_hash: 'deadbeef',
        locale: 'en',
        click_id: 'click-1',
        draft_was_empty: true,
      })

      expect(hoisted.mockCapture).toHaveBeenCalledWith(
        TelemetryEvents.AGENT_STARTER_PROMPT_CLICKED,
        {
          prompt_id: 'slot_3',
          prompt_index: 2,
          prompt_count: 5,
          visible_prompt_count: 5,
          prompt_text_hash: 'deadbeef',
          locale: 'en',
          click_id: 'click-1',
          draft_was_empty: true,
        },
      )
    })

    it('captures free-use notice interactions with their placement', async () => {
      const provider = createProvider()
      await vi.dynamicImportSettled()

      provider.trackAgentFreeUseNotice({
        action: 'dismissed',
        placement: 'top-banner',
      })

      expect(hoisted.mockCapture).toHaveBeenCalledWith(
        TelemetryEvents.AGENT_FREE_USE_NOTICE,
        { action: 'dismissed', placement: 'top-banner' },
      )
    })

    it('captures panel-open experiment exposure with the PostHog arm', async () => {
      const provider = createProvider()
      await vi.dynamicImportSettled()

      provider.trackAgentFreeUseExposure({
        placement: 'control',
        '$feature/agent-free-use-message-placement': 'control',
      })

      expect(hoisted.mockCapture).toHaveBeenCalledWith(
        TelemetryEvents.AGENT_FREE_USE_EXPOSURE,
        {
          placement: 'control',
          '$feature/agent-free-use-message-placement': 'control',
        },
      )
    })

    it('captures credit-usage experiment exposure with the PostHog arm', async () => {
      const provider = createProvider()
      await vi.dynamicImportSettled()

      provider.trackAgentCreditUsageExposure({
        variant: 'treatment',
        '$feature/agent-credit-usage-summary': 'treatment',
      })

      expect(hoisted.mockCapture).toHaveBeenCalledWith(
        TelemetryEvents.AGENT_CREDIT_USAGE_EXPOSURE,
        {
          variant: 'treatment',
          '$feature/agent-credit-usage-summary': 'treatment',
        },
      )
    })

    it('captures link dedup drop events with metadata', async () => {
      const provider = createProvider()
      await vi.dynamicImportSettled()

      provider.trackLinkDedupDrop({
        droppedLinkId: 7,
        survivorLinkId: 3,
        target: '12:0',
      })

      expect(hoisted.mockCapture).toHaveBeenCalledWith(
        TelemetryEvents.LINK_DEDUP_DROP,
        { droppedLinkId: 7, survivorLinkId: 3, target: '12:0' },
      )
    })

    it('captures a skipped auto top-up notice and its fix by reason', async () => {
      const provider = createProvider()
      await vi.dynamicImportSettled()

      provider.trackAutoTopUpSkipShown({ reason: 'monthly_limit' })
      provider.trackAutoTopUpSkipRecoveryClicked({
        reason: 'monthly_limit',
        action: 'change_monthly_limit',
      })

      expect(hoisted.mockCapture).toHaveBeenCalledWith(
        'billing:auto_top_up_skip_shown',
        { reason: 'monthly_limit' },
      )
      expect(hoisted.mockCapture).toHaveBeenCalledWith(
        'billing:auto_top_up_skip_recovery_clicked',
        { reason: 'monthly_limit', action: 'change_monthly_limit' },
      )
    })

    it('captures payment recovery impressions and clicks by surface', async () => {
      const provider = createProvider()
      await vi.dynamicImportSettled()

      provider.trackPaymentRecoveryShown({
        surface: 'paused_dialog',
        workspace_id: 'ws-paused',
        can_manage_billing: true,
        renewal_invoice_available: null,
      })
      provider.trackPaymentRecoveryClicked({
        surface: 'paused_dialog',
        workspace_id: 'ws-paused',
        action: 'update_payment',
      })

      expect(hoisted.mockCapture).toHaveBeenCalledWith(
        'billing:payment_recovery_shown',
        {
          surface: 'paused_dialog',
          workspace_id: 'ws-paused',
          can_manage_billing: true,
          renewal_invoice_available: null,
        },
      )
      expect(hoisted.mockCapture).toHaveBeenCalledWith(
        'billing:payment_recovery_clicked',
        {
          surface: 'paused_dialog',
          workspace_id: 'ws-paused',
          action: 'update_payment',
        },
      )
    })

    it('captures the tax exemption funnel by workspace and status', async () => {
      const provider = createProvider()
      await vi.dynamicImportSettled()
      const workspace = { workspace_id: 'ws-tax' }

      provider.trackTaxExemptionViewed({ ...workspace, status: 'expired' })
      provider.trackTaxExemptionUploadOpened({
        ...workspace,
        status: 'expired',
      })
      provider.trackTaxExemptionSubmitted(workspace)
      provider.trackTaxExemptionUploadFailed({
        ...workspace,
        reason: 'invalid_pdf',
      })

      expect(hoisted.mockCapture.mock.calls).toEqual(
        expect.arrayContaining([
          ['billing:tax_exemption_viewed', { ...workspace, status: 'expired' }],
          [
            'billing:tax_exemption_upload_opened',
            { ...workspace, status: 'expired' },
          ],
          ['billing:tax_exemption_submitted', workspace],
          [
            'billing:tax_exemption_upload_failed',
            { ...workspace, reason: 'invalid_pdf' },
          ],
        ]),
      )
    })

    it('captures the billing address correction funnel by workspace', async () => {
      const provider = createProvider()
      await vi.dynamicImportSettled()
      const workspace = { workspace_id: 'ws-tax' }

      provider.trackBillingAddressCorrectionShown(workspace)
      provider.trackBillingAddressCorrectionClicked(workspace)
      provider.trackBillingAddressCorrectionSessionFailed({
        ...workspace,
        reason: 'conflict',
      })
      provider.trackBillingAddressCorrectionReturned({
        ...workspace,
        status: 'verified',
      })

      expect(hoisted.mockCapture.mock.calls).toEqual(
        expect.arrayContaining([
          ['billing:address_correction_shown', workspace],
          ['billing:address_correction_clicked', workspace],
          [
            'billing:address_correction_session_failed',
            { ...workspace, reason: 'conflict' },
          ],
          [
            'billing:address_correction_returned',
            { ...workspace, status: 'verified' },
          ],
        ]),
      )
    })

    it('captures version update surface impressions with metadata', async () => {
      const provider = createProvider()
      await vi.dynamicImportSettled()

      provider.trackVersionUpdateSurfaceShown({
        surface: 'whats_new_popup',
        release_version: '1.2.0',
        current_version: '1.1.0',
        attention: 'high',
      })

      expect(hoisted.mockCapture).toHaveBeenCalledWith(
        TelemetryEvents.VERSION_UPDATE_SURFACE_SHOWN,
        {
          surface: 'whats_new_popup',
          release_version: '1.2.0',
          current_version: '1.1.0',
          attention: 'high',
        },
      )
    })

    it('captures pushed-message lifecycle steps with metadata', async () => {
      const provider = createProvider()
      await vi.dynamicImportSettled()

      provider.trackMessageLifecycleRecorded({
        message_id: 'survey:onboarding',
        message_version: 2,
        kind: 'dismissed',
        attempt_id: 'attempt-2',
      })

      expect(hoisted.mockCapture).toHaveBeenCalledWith(
        TelemetryEvents.MESSAGE_LIFECYCLE_RECORDED,
        {
          message_id: 'survey:onboarding',
          message_version: 2,
          kind: 'dismissed',
          attempt_id: 'attempt-2',
        },
      )
    })

    it('captures one lifecycle step with its reason', async () => {
      const provider = createProvider()
      await vi.dynamicImportSettled()
      hoisted.mockCapture.mockClear()

      provider.trackMessageLifecycleRecorded({
        message_id: 'whats_new:0.50.0',
        message_version: 1,
        kind: 'collision',
        attempt_id: 'attempt-3',
        reason: 'slot_held',
      })

      expect(hoisted.mockCapture).toHaveBeenCalledExactlyOnceWith(
        TelemetryEvents.MESSAGE_LIFECYCLE_RECORDED,
        {
          message_id: 'whats_new:0.50.0',
          message_version: 1,
          kind: 'collision',
          attempt_id: 'attempt-3',
          reason: 'slot_held',
        },
      )
    })

    it('captures version update surface resolutions with metadata', async () => {
      const provider = createProvider()
      await vi.dynamicImportSettled()

      provider.trackVersionUpdateSurfaceResolved({
        surface: 'release_toast',
        release_version: '1.2.0',
        action: 'update_clicked',
      })

      expect(hoisted.mockCapture).toHaveBeenCalledWith(
        TelemetryEvents.VERSION_UPDATE_SURFACE_RESOLVED,
        {
          surface: 'release_toast',
          release_version: '1.2.0',
          action: 'update_clicked',
        },
      )
    })

    it('captures auth failure events with metadata', async () => {
      const provider = createProvider()
      await vi.dynamicImportSettled()

      provider.trackAuthFailed({
        error_code: 'auth/user-not-found',
        auth_action: 'email_sign_in',
      })

      expect(hoisted.mockCapture).toHaveBeenCalledWith(
        TelemetryEvents.USER_AUTH_FAILED,
        {
          error_code: 'auth/user-not-found',
          auth_action: 'email_sign_in',
        },
      )
    })

    it('captures unified auth retry and refresh outcomes', async () => {
      const provider = createProvider()
      await vi.dynamicImportSettled()

      provider.trackUnifiedAuthRetry({
        transport: 'ws',
        outcome: 'failed',
        failure_reason: 'token_unavailable',
      })
      provider.trackUnifiedAuthRefresh({
        outcome: 'retry_scheduled',
        retry_count: 1,
      })

      expect(hoisted.mockCapture).toHaveBeenCalledWith(
        TelemetryEvents.UNIFIED_AUTH_RETRY_FAILED,
        {
          transport: 'ws',
          outcome: 'failed',
          failure_reason: 'token_unavailable',
        },
      )
      expect(hoisted.mockCapture).toHaveBeenCalledWith(
        TelemetryEvents.UNIFIED_AUTH_REFRESH_FAILED,
        { outcome: 'retry_scheduled', retry_count: 1 },
      )
    })

    it.for([
      {
        name: 'session_bootstrap',
        properties: { outcome: 'restored', origin: 'https://cloud.comfy.org' },
      },
      {
        name: 'session_signed_out_remotely',
        properties: { origin: 'https://cloud.comfy.org' },
      },
    ] as const)('captures the web session event $name as is', async (event) => {
      const provider = createProvider()
      await vi.dynamicImportSettled()

      provider.trackWebSessionEvent(event)

      expect(hoisted.mockCapture).toHaveBeenCalledWith(
        event.name,
        event.properties,
      )
    })

    it.for<SsoTelemetryEvent>([
      {
        name: 'app:sso_continue_clicked',
        properties: { surface: 'cloud_signup', flow_id: 'flow-1' },
      },
      {
        name: 'app:sso_sign_in_completed',
        properties: { surface: 'cloud_login', flow_id: 'flow-1' },
      },
      {
        name: 'app:sso_workspace_landed',
        properties: {
          surface: 'cloud_login',
          flow_id: 'flow-1',
          landed_in_default_workspace: true,
        },
      },
    ])('captures the SSO event $name as is', async (event) => {
      const provider = createProvider()
      await vi.dynamicImportSettled()

      provider.trackSsoEvent(event)

      expect(hoisted.mockCapture).toHaveBeenCalledWith(
        event.name,
        event.properties,
      )
    })

    it('captures the Run on Cloud deploy setup dialog shown from the errors panel as is', async () => {
      const provider = createProvider()
      await vi.dynamicImportSettled()
      const event: RunOnCloudTelemetryEvent = {
        name: 'app:run_on_cloud_dialog_shown',
        properties: { state: 'deploy_setup', source: 'errors_panel' },
      }

      provider.trackRunOnCloudEvent(event)

      expect(hoisted.mockCapture).toHaveBeenCalledExactlyOnceWith(
        'app:run_on_cloud_dialog_shown',
        { state: 'deploy_setup', source: 'errors_panel' },
      )
    })

    it('captures a custom deployment Dialog opened under the server event family', async () => {
      const provider = createProvider()
      await vi.dynamicImportSettled()
      const event: CustomDeploymentTelemetryEvent = {
        name: 'platform:editor_deploy_opened',
        properties: {
          entry: 'run_on_row',
          step: 'new',
          workspace_id: 'ws-1',
          deployment_id: null,
        },
      }

      provider.trackCustomDeploymentEvent(event)

      expect(hoisted.mockCapture).toHaveBeenCalledExactlyOnceWith(
        'platform:editor_deploy_opened',
        {
          entry: 'run_on_row',
          step: 'new',
          workspace_id: 'ws-1',
          deployment_id: null,
        },
      )
    })

    it('captures an MCP settings action with its assistant and action', async () => {
      const provider = createProvider()
      await vi.dynamicImportSettled()
      const event: McpSettingsTelemetryEvent = {
        name: 'app:mcp_settings_action_taken',
        properties: { assistant: 'chatgpt', action: 'open_add_to_assistant' },
      }

      provider.trackMcpSettingsEvent(event)

      expect(hoisted.mockCapture).toHaveBeenCalledExactlyOnceWith(
        'app:mcp_settings_action_taken',
        { assistant: 'chatgpt', action: 'open_add_to_assistant' },
      )
    })

    it.for([
      {
        reason: 'page_unload',
        options: [{ transport: 'sendBeacon', send_instantly: true }],
      },
      { reason: 'close_button', options: [] },
    ] as const)(
      'sends a custom build exit on $reason, using a beacon only on unload',
      async ({ reason, options }) => {
        const provider = createProvider()
        await vi.dynamicImportSettled()
        const event: CustomDeploymentTelemetryEvent = {
          name: 'platform:editor_deploy_exited',
          properties: {
            entry: 'run_on_row',
            workspace_id: 'ws-1',
            builder_session_id: null,
            reason,
            had_user_action: false,
            continued: false,
            cloud_compatibility: 'empty',
            guidance_shown: 'empty',
          },
        }
        provider.trackCustomDeploymentEvent(event)

        expect(hoisted.mockCapture).toHaveBeenCalledExactlyOnceWith(
          event.name,
          event.properties,
          ...options,
        )
      },
    )

    it('captures projects telemetry events with and without properties', async () => {
      const provider = createProvider()
      await vi.dynamicImportSettled()
      const withProps: ProjectsTelemetryEvent = {
        name: 'projects:switcher_opened',
        properties: { project_count_bucket: '2-5' },
      }
      const withoutProps: ProjectsTelemetryEvent = {
        name: 'projects:owner_notice_viewed',
      }

      provider.trackProjectsEvent(withProps)
      provider.trackProjectsEvent(withoutProps)

      expect(hoisted.mockCapture).toHaveBeenNthCalledWith(
        1,
        'projects:switcher_opened',
        { project_count_bucket: '2-5' },
      )
      expect(hoisted.mockCapture).toHaveBeenNthCalledWith(
        2,
        'projects:owner_notice_viewed',
        {},
      )
    })

    it('captures lineage events', async () => {
      const provider = createProvider()
      await vi.dynamicImportSettled()

      provider.trackLineageEvent({
        name: 'lineage:export_created',
        properties: { outcome: 'downloaded' },
      })

      expect(hoisted.mockCapture).toHaveBeenCalledExactlyOnceWith(
        'lineage:export_created',
        { outcome: 'downloaded' },
      )
    })

    it('captures reply media load failures', async () => {
      const provider = createProvider()
      await vi.dynamicImportSettled()

      const metadata = {
        media_kind: 'video',
        url_type: 'api_view',
        resource_kind: 'temp',
        environment: 'cloud',
        status: 404,
      } as const
      provider.trackAgentReplyMediaLoadFailed(metadata)

      expect(hoisted.mockCapture).toHaveBeenCalledExactlyOnceWith(
        TelemetryEvents.AGENT_REPLY_MEDIA_LOAD_FAILED,
        metadata,
      )
    })

    it('captures image load failures', async () => {
      const provider = createProvider()
      await vi.dynamicImportSettled()

      provider.trackImageLoadFailed({ source: 'node_image_preview' })

      expect(hoisted.mockCapture).toHaveBeenCalledWith(
        TelemetryEvents.IMAGE_LOAD_FAILED,
        { source: 'node_image_preview' },
      )
    })

    it.for([
      ['completed', TelemetryEvents.ASSET_DOWNLOAD_COMPLETED],
      ['failed', TelemetryEvents.ASSET_DOWNLOAD_FAILED],
    ] as const)(
      'captures a %s asset download',
      async ([outcome, eventName]) => {
        const provider = createProvider()
        await vi.dynamicImportSettled()
        const metadata = {
          outcome,
          phase: 'headers',
          auth_credential: 'session-cookie',
          route: 'view',
          media_kind: 'video',
          surface: 'node_preview',
          duration_ms: 80,
          page_age_ms: 9000,
          online: true,
        } as const

        provider.trackAssetDownload(metadata)

        expect(hoisted.mockCapture).toHaveBeenCalledWith(eventName, metadata)
      },
    )

    it('captures the startup breakdown so it is explorable alongside Datadog', async () => {
      const provider = createProvider()
      await vi.dynamicImportSettled()

      const metadata = {
        total_ms: 5200,
        outcome: 'timed_out',
        phase_count: 1,
        untraced_ms: 2700,
        hidden_ms: 0,
        visible_ms: 5200,
        phases: { 'auth-gate/user-store': 2500 },
        pending: ['bootstrap/object-info'],
      } satisfies BootstrapCompleteMetadata

      provider.trackBootstrapComplete(metadata)

      expect(hoisted.mockCapture).toHaveBeenCalledWith(
        TelemetryEvents.BOOTSTRAP_COMPLETE,
        metadata,
      )
    })

    it('captures enriched execution starts with client attribution', async () => {
      const provider = createProvider()
      await vi.dynamicImportSettled()

      provider.trackRunButton(runButtonProperties())
      provider.trackWorkflowExecution()

      expect(hoisted.mockCapture).toHaveBeenCalledWith(
        TelemetryEvents.EXECUTION_START,
        {
          ...hoisted.executionContext,
          trigger_source: 'keybinding',
          agent_panel_open: false,
          event_source: 'web-sdk',
        },
      )

      provider.trackWorkflowExecution()

      expect(hoisted.mockCapture).toHaveBeenLastCalledWith(
        TelemetryEvents.EXECUTION_START,
        {
          ...hoisted.executionContext,
          trigger_source: 'unknown',
          agent_panel_open: false,
          event_source: 'web-sdk',
        },
      )
    })

    // Two executions rather than one: a provider that sampled the panel once
    // and reused the answer would still satisfy the carry-over case below.
    it('samples the panel state afresh for each execution', async () => {
      const provider = createProvider()
      await vi.dynamicImportSettled()

      hoisted.agentPanelOpen = true
      provider.trackWorkflowExecution()

      expect(hoisted.mockCapture).toHaveBeenLastCalledWith(
        TelemetryEvents.EXECUTION_START,
        expect.objectContaining({ agent_panel_open: true }),
      )

      hoisted.agentPanelOpen = false
      provider.trackWorkflowExecution()

      expect(hoisted.mockCapture).toHaveBeenLastCalledWith(
        TelemetryEvents.EXECUTION_START,
        expect.objectContaining({ agent_panel_open: false }),
      )
    })

    it('does not carry a panel state from a click that never executed', async () => {
      const provider = createProvider()
      await vi.dynamicImportSettled()
      hoisted.agentPanelOpen = true
      provider.trackRunButton(runButtonProperties({ agent_panel_open: true }))

      hoisted.agentPanelOpen = false
      provider.trackWorkflowExecution()

      expect(hoisted.mockCapture).toHaveBeenLastCalledWith(
        TelemetryEvents.EXECUTION_START,
        expect.objectContaining({ agent_panel_open: false }),
      )
    })

    it('captures execution outcomes with client attribution', async () => {
      const provider = createProvider()
      await vi.dynamicImportSettled()

      provider.trackExecutionSuccess({ jobId: 'job-1' })
      provider.trackExecutionError({
        jobId: 'job-2',
        nodeId: 'node-3',
        nodeType: 'LoadImage',
        error: 'failed',
      })

      expect(hoisted.mockCapture).toHaveBeenCalledWith(
        TelemetryEvents.EXECUTION_SUCCESS,
        {
          jobId: 'job-1',
          event_source: 'web-sdk',
        },
      )
      expect(hoisted.mockCapture).toHaveBeenCalledWith(
        TelemetryEvents.EXECUTION_ERROR,
        {
          jobId: 'job-2',
          nodeId: 'node-3',
          nodeType: 'LoadImage',
          error: 'failed',
          event_source: 'web-sdk',
        },
      )
    })

    it.for([
      ['flow_opened', TelemetryEvents.SUBSCRIPTION_CANCEL_FLOW_OPENED, {}],
      ['confirmed', TelemetryEvents.SUBSCRIPTION_CANCEL_CONFIRMED, {}],
      ['abandoned', TelemetryEvents.SUBSCRIPTION_CANCEL_ABANDONED, {}],
      [
        'failed',
        TelemetryEvents.SUBSCRIPTION_CANCEL_FAILED,
        { error_message: 'timed out' },
      ],
    ] as const)(
      'captures %s cancellation stage',
      async ([stage, event, extra]) => {
        const provider = createProvider()
        await vi.dynamicImportSettled()

        provider.trackSubscriptionCancellation(stage, {
          current_tier: 'standard',
          ...extra,
        })

        expect(hoisted.mockCapture).toHaveBeenCalledWith(event, {
          current_tier: 'standard',
          ...extra,
        })
      },
    )

    it.for([
      {
        event: TelemetryEvents.AGENT_MESSAGE_FEEDBACK,
        track: (provider: PostHogTelemetryProvider) =>
          provider.trackAgentMessageFeedback({
            message_id: 'turn-1',
            turn_id: 'turn-1',
            vote: 'up',
            workflow_id: 'workflow-1',
          }),
        properties: {
          message_id: 'turn-1',
          turn_id: 'turn-1',
          vote: 'up',
          workflow_id: 'workflow-1',
        },
      },
      {
        event: TelemetryEvents.AGENT_ATTACH_BUTTON_CLICKED,
        track: (provider: PostHogTelemetryProvider) =>
          provider.trackAgentAttachButtonClicked({ method: 'drag_drop' }),
        properties: { method: 'drag_drop' },
      },
      {
        event: TelemetryEvents.AGENT_STOP_CLICKED,
        track: (provider: PostHogTelemetryProvider) =>
          provider.trackAgentStopClicked({
            method: 'escape',
            turn_id: 'turn-1',
            turn_elapsed_ms: 400,
          }),
        properties: {
          method: 'escape',
          turn_id: 'turn-1',
          turn_elapsed_ms: 400,
        },
      },
      {
        event: TelemetryEvents.AGENT_WORKFLOW_BOUND,
        track: (provider: PostHogTelemetryProvider) =>
          provider.trackAgentWorkflowBound({
            thread_id: 'thread-1',
            workflow_id: 'workflow-2',
            prev_workflow_id: 'workflow-1',
            bind_source: 'active_tab',
          }),
        properties: {
          thread_id: 'thread-1',
          workflow_id: 'workflow-2',
          prev_workflow_id: 'workflow-1',
          bind_source: 'active_tab',
        },
      },
      {
        event: TelemetryEvents.AGENT_RUN_APPROVAL_SHOWN,
        track: (provider: PostHogTelemetryProvider) =>
          provider.trackAgentRunApprovalShown({
            ask_id: 'ask-1',
            turn_id: 'turn-1',
            workflow_id: null,
          }),
        properties: { ask_id: 'ask-1', turn_id: 'turn-1', workflow_id: null },
      },
      {
        event: TelemetryEvents.AGENT_RUN_COST_ESTIMATE_SHOWN,
        track: (provider: PostHogTelemetryProvider) =>
          provider.trackAgentRunCostEstimateShown({
            ask_id: 'a1',
            workflow_id: 'w1',
            min_credits: 19,
            max_credits: 19,
            priced_count: 2,
            per_unit_count: 0,
            unpriced_count: 1,
            coverage: 'partial',
            is_lower_bound: true,
            approximate: false,
          }),
        properties: {
          ask_id: 'a1',
          workflow_id: 'w1',
          min_credits: 19,
          max_credits: 19,
          priced_count: 2,
          per_unit_count: 0,
          unpriced_count: 1,
          coverage: 'partial',
          is_lower_bound: true,
          approximate: false,
        },
      },
      {
        event: TelemetryEvents.AGENT_RUN_APPROVAL_RESOLVED,
        track: (provider: PostHogTelemetryProvider) =>
          provider.trackAgentRunApprovalResolved({
            ask_id: 'ask-1',
            turn_id: 'turn-1',
            decision: 'open_workflow',
            time_to_decide_ms: 500,
          }),
        properties: {
          ask_id: 'ask-1',
          turn_id: 'turn-1',
          decision: 'open_workflow',
          time_to_decide_ms: 500,
        },
      },
      {
        event: TelemetryEvents.AGENT_RUN_APPROVAL_ANSWER_FAILED,
        track: (provider: PostHogTelemetryProvider) =>
          provider.trackAgentRunApprovalAnswerFailed({
            ask_id: 'ask-1',
            turn_id: 'turn-1',
          }),
        properties: { ask_id: 'ask-1', turn_id: 'turn-1' },
      },
      {
        event: TelemetryEvents.AGENT_RUN_APPROVAL_RECOVERY_ATTEMPTED,
        track: (provider: PostHogTelemetryProvider) =>
          provider.trackAgentRunApprovalRecoveryAttempted({
            ask_id: 'ask-1',
            turn_id: 'turn-1',
            cause: 'reconnect',
          }),
        properties: { ask_id: 'ask-1', turn_id: 'turn-1', cause: 'reconnect' },
      },
      {
        event: TelemetryEvents.AGENT_RUN_APPROVAL_RECOVERY_OUTCOME,
        track: (provider: PostHogTelemetryProvider) =>
          provider.trackAgentRunApprovalRecoveryOutcome({
            ask_id: 'ask-1',
            turn_id: 'turn-1',
            cause: 'reconnect',
            outcome: 'restored',
          }),
        properties: {
          ask_id: 'ask-1',
          turn_id: 'turn-1',
          cause: 'reconnect',
          outcome: 'restored',
        },
      },
      {
        event: TelemetryEvents.AGENT_RUN_MODE_CHANGED,
        track: (provider: PostHogTelemetryProvider) =>
          provider.trackAgentRunModeChanged({
            from: 'ask_approval',
            to: 'auto',
          }),
        properties: { from: 'ask_approval', to: 'auto' },
      },
      {
        event: TelemetryEvents.AGENT_SKILL_SELECTED,
        track: (provider: PostHogTelemetryProvider) =>
          provider.trackAgentSkillSelected({
            source: 'slash_picker',
            skill_kind: 'built_in',
          }),
        properties: { source: 'slash_picker', skill_kind: 'built_in' },
      },
      {
        event: TelemetryEvents.AGENT_SKILL_SAVED,
        track: (provider: PostHogTelemetryProvider) =>
          provider.trackAgentSkillSaved({ mode: 'add', outcome: 'rejected' }),
        properties: { mode: 'add', outcome: 'rejected' },
      },
      {
        event: TelemetryEvents.AGENT_THREAD_STARTED,
        track: (provider: PostHogTelemetryProvider) =>
          provider.trackAgentThreadStarted({ source: 'first_open' }),
        properties: { source: 'first_open' },
      },
      {
        event: TelemetryEvents.AGENT_CONSENT_NOT_OFFERED,
        track: (provider: PostHogTelemetryProvider) =>
          provider.trackAgentConsentNotOffered({ reason: 'tour_active' }),
        properties: { reason: 'tour_active' },
      },
      {
        event: TelemetryEvents.FIRST_RUN_SCREEN_DISMISSED,
        track: (provider: PostHogTelemetryProvider) =>
          provider.trackFirstRunScreenDismissed({
            method: 'template_selected',
            visible_duration_ms: 8400,
          }),
        properties: {
          method: 'template_selected',
          visible_duration_ms: 8400,
        },
      },
      {
        event: TelemetryEvents.AGENT_PANEL_RENDER_STALLED,
        track: (provider: PostHogTelemetryProvider) =>
          provider.trackAgentPanelRenderStalled({ stage: 'dock_unresolved' }),
        properties: { stage: 'dock_unresolved' },
      },
      {
        event: TelemetryEvents.AGENT_CONSENT_OFFER_EXITED,
        track: (provider: PostHogTelemetryProvider) =>
          provider.trackAgentConsentOfferExited({
            exit: 'consent_unresolved',
            stage: 'load',
            retry_armed: false,
          }),
        properties: {
          exit: 'consent_unresolved',
          stage: 'load',
          retry_armed: false,
        },
      },
      {
        event: TelemetryEvents.AGENT_CONSENT_OFFER_EXITED,
        track: (provider: PostHogTelemetryProvider) =>
          provider.trackAgentConsentOfferExited({
            exit: 'card_closed_before_mount',
            stage: 'request',
            retry_armed: false,
            trigger: 'first_load',
          }),
        properties: {
          exit: 'card_closed_before_mount',
          stage: 'request',
          retry_armed: false,
          trigger: 'first_load',
        },
      },
      {
        event: TelemetryEvents.AGENT_ONBOARDING_NOT_SHOWN,
        track: (provider: PostHogTelemetryProvider) =>
          provider.trackAgentOnboardingNotShown({
            reason: 'target_missing',
            step: 2,
          }),
        properties: { reason: 'target_missing', step: 2 },
      },
      {
        event: TelemetryEvents.AGENT_TARGET_UNAVAILABLE,
        track: (provider: PostHogTelemetryProvider) =>
          provider.trackAgentTargetUnavailable({
            cause: 'restore_not_listed',
            workflow_id: 'wf-1',
            startup_tab_restore_settled: false,
          }),
        properties: {
          cause: 'restore_not_listed',
          workflow_id: 'wf-1',
          startup_tab_restore_settled: false,
        },
      },
      {
        event: TelemetryEvents.AGENT_SEND_GATED,
        track: (provider: PostHogTelemetryProvider) =>
          provider.trackAgentSendGated({
            gate: 'consent',
            outcome: 'dropped',
            reason: 'dismissed',
            client_message_id: 'client-message-1',
            held_ms: 1200,
            thread_id: null,
            client_session_id: 'client-session-1',
          }),
        properties: {
          gate: 'consent',
          outcome: 'dropped',
          reason: 'dismissed',
          client_message_id: 'client-message-1',
          held_ms: 1200,
          thread_id: null,
          client_session_id: 'client-session-1',
        },
      },
    ])(
      'captures $event with its properties $properties',
      async ({ event, track, properties }) => {
        const provider = createProvider()
        await vi.dynamicImportSettled()

        track(provider)

        expect(hoisted.mockCapture).toHaveBeenCalledWith(event, properties)
      },
    )

    it.for([
      {
        event: TelemetryEvents.AGENT_PAYWALL_SHOWN,
        track: (provider: PostHogTelemetryProvider) =>
          provider.trackAgentPaywallShown({
            reason: 'subscription_inactive',
            surface: 'credits_exhausted',
          }),
        properties: {
          reason: 'subscription_inactive',
          surface: 'credits_exhausted',
        },
      },
      {
        event: TelemetryEvents.AGENT_PAYWALL_CTA_CLICKED,
        track: (provider: PostHogTelemetryProvider) =>
          provider.trackAgentPaywallCtaClicked({
            cta: 'add_credits',
            surface: 'refused_send',
          }),
        properties: { cta: 'add_credits', surface: 'refused_send' },
      },
      {
        event: TelemetryEvents.AGENT_CREDIT_TRANSITION_NOTICE,
        track: (provider: PostHogTelemetryProvider) =>
          provider.trackAgentCreditTransitionNotice({ action: 'shown' }),
        properties: { action: 'shown' },
      },
    ])('captures $event', async ({ event, track, properties }) => {
      const provider = createProvider()
      await vi.dynamicImportSettled()

      track(provider)

      expect(hoisted.mockCapture).toHaveBeenCalledWith(event, properties)
    })

    it('captures resubscribe clicks with their source', async () => {
      const provider = createProvider()
      await vi.dynamicImportSettled()

      provider.trackResubscribeClicked({ source: 'settings_billing_panel' })

      expect(hoisted.mockCapture).toHaveBeenCalledWith(
        TelemetryEvents.RESUBSCRIBE_BUTTON_CLICKED,
        { source: 'settings_billing_panel' },
      )
    })

    it('captures workspace invite failures with attempted/failed counts', async () => {
      const provider = createProvider()
      await vi.dynamicImportSettled()

      provider.trackWorkspaceInviteFailed({
        source: 'settings_members',
        attempted_count: 3,
        failed_count: 1,
      })

      expect(hoisted.mockCapture).toHaveBeenCalledWith(
        TelemetryEvents.WORKSPACE_INVITE_FAILED,
        { source: 'settings_members', attempted_count: 3, failed_count: 1 },
      )
    })

    it.for<[BillingTelemetryEvent, string]>([
      [
        {
          operation: 'subscription_checkout',
          stage: 'succeeded',
          outcome: 'success',
          billing_op_id: 'op-checkout',
          tier: 'pro',
          cycle: 'monthly',
          checkout_type: 'new',
        },
        TelemetryEvents.BILLING_SUBSCRIPTION_CHECKOUT_SUCCEEDED,
      ],
      [
        {
          operation: 'subscription_checkout',
          stage: 'failed',
          outcome: 'failure',
          checkout_attempt_id: 'attempt-abandoned',
          tier: 'pro',
          cycle: 'monthly',
          checkout_type: 'new',
          failure_category: 'unknown',
        },
        TelemetryEvents.BILLING_SUBSCRIPTION_CHECKOUT_FAILED,
      ],
      [
        {
          operation: 'operation',
          stage: 'succeeded',
          outcome: 'success',
          billing_op_id: 'op-cancel',
          operation_type: 'cancel',
          duration_ms: 4200,
        },
        TelemetryEvents.BILLING_OPERATION_SUCCEEDED,
      ],
      [
        {
          operation: 'operation',
          stage: 'failed',
          outcome: 'failure',
          billing_op_id: 'opaque-op-id',
          operation_type: 'subscription',
          tier: 'pro',
          cycle: 'monthly',
          checkout_type: 'new',
          payment_intent_source: 'subscribe_to_run',
          failure_category: 'provider_decline',
        },
        TelemetryEvents.BILLING_OPERATION_FAILED,
      ],
      [
        {
          operation: 'operation',
          stage: 'timeout',
          outcome: 'failure',
          billing_op_id: 'op-timeout',
          operation_type: 'topup',
          failure_category: 'poll_timeout',
        },
        TelemetryEvents.BILLING_OPERATION_TIMEOUT,
      ],
      [
        {
          operation: 'resubscribe',
          stage: 'succeeded',
          outcome: 'success',
          source: 'settings_billing_panel',
        },
        TelemetryEvents.BILLING_RESUBSCRIBE_SUCCEEDED,
      ],
      [
        {
          operation: 'resubscribe',
          stage: 'failed',
          outcome: 'failure',
          source: 'settings_billing_panel',
          failure_category: 'unknown',
        },
        TelemetryEvents.BILLING_RESUBSCRIBE_FAILED,
      ],
      [
        { operation: 'topup', stage: 'succeeded', outcome: 'success' },
        TelemetryEvents.BILLING_TOPUP_SUCCEEDED,
      ],
      [
        {
          operation: 'topup',
          stage: 'failed',
          outcome: 'failure',
          failure_category: 'provider_decline',
        },
        TelemetryEvents.BILLING_TOPUP_FAILED,
      ],
      [
        {
          operation: 'downgrade_to_personal',
          stage: 'started',
          outcome: 'pending',
          member_removal_count: 2,
          member_removal_failures: 0,
        },
        TelemetryEvents.BILLING_DOWNGRADE_TO_PERSONAL_STARTED,
      ],
      [
        {
          operation: 'downgrade_to_personal',
          stage: 'succeeded',
          outcome: 'success',
          member_removal_count: 2,
          member_removal_failures: 0,
          target_tier: 'standard',
        },
        TelemetryEvents.BILLING_DOWNGRADE_TO_PERSONAL_SUCCEEDED,
      ],
      [
        {
          operation: 'downgrade_to_personal',
          stage: 'failed',
          outcome: 'failure',
          member_removal_count: 2,
          member_removal_failures: 1,
          failure_category: 'unknown',
          error_code: 'member_removal_failed',
        },
        TelemetryEvents.BILLING_DOWNGRADE_TO_PERSONAL_FAILED,
      ],
    ])('captures canonical billing event %#', async ([event, eventName]) => {
      const provider = createProvider()
      await vi.dynamicImportSettled()

      provider.trackBillingEvent(event)

      expect(hoisted.mockCapture).toHaveBeenCalledWith(eventName, {
        ...event,
        billing_surface: 'cloud_app',
      })
    })

    it('drops fields outside the billing telemetry contract', async () => {
      const provider = createProvider()
      const event = {
        operation: 'topup',
        stage: 'failed',
        outcome: 'failure',
        billing_op_id: 'opaque-op-id',
        failure_category: 'unknown',
        error_message: 'raw provider response',
        email: 'user@example.com',
      } satisfies BillingTelemetryEvent & {
        error_message: string
        email: string
      }
      await vi.dynamicImportSettled()

      provider.trackBillingEvent(event)

      expect(hoisted.mockCapture).toHaveBeenCalledWith(
        TelemetryEvents.BILLING_TOPUP_FAILED,
        {
          operation: 'topup',
          stage: 'failed',
          outcome: 'failure',
          billing_op_id: 'opaque-op-id',
          failure_category: 'unknown',
          billing_surface: 'cloud_app',
        },
      )
    })

    it('stamps the cloud app surface on checkout journey events', async () => {
      const provider = createProvider()
      const event = {
        checkout_journey_id: 'journey-1',
        checkout_entered_at: '2026-10-01T00:00:00.000Z',
        assignment_status: 'unavailable',
        entry_flow: 'initial_subscription',
        entry_source: 'other',
        ui_mode: 'full_page',
        phase: 'entered',
        payment_intent_source: 'subscribe_to_run',
      } satisfies CheckoutJourneyTelemetryEvent
      await vi.dynamicImportSettled()

      provider.trackCheckoutJourneyEvent(event)

      expect(hoisted.mockCapture).toHaveBeenCalledWith(
        'billing.checkout.entered',
        { ...event, schema_version: 1, billing_surface: 'cloud_app' },
      )
    })

    it.for([
      {
        exit: 'page_exit',
        options: [{ transport: 'sendBeacon', send_instantly: true }],
      },
      { exit: 'dialog_close', options: [] },
    ] as const)(
      'captures a checkout abandoned at $exit with the matching transport',
      async ({ exit, options }) => {
        const provider = createProvider()
        const event = {
          checkout_journey_id: 'journey-1',
          checkout_entered_at: '2026-10-01T00:00:00.000Z',
          assignment_status: 'unavailable',
          entry_flow: 'topup',
          entry_source: 'settings_billing',
          phase: 'abandoned',
          last_phase: 'entered',
          exit,
        } satisfies CheckoutJourneyTelemetryEvent
        await vi.dynamicImportSettled()

        provider.trackCheckoutJourneyEvent(event)

        expect(hoisted.mockCapture).toHaveBeenCalledWith(
          'billing.checkout.abandoned',
          { ...event, schema_version: 1, billing_surface: 'cloud_app' },
          ...options,
        )
      },
    )

    it('captures widget favorite toggled events with their metadata', async () => {
      const provider = createProvider()
      await vi.dynamicImportSettled()

      provider.trackWidgetFavoriteToggled({
        node_type: 'CheckpointLoaderSimple',
        widget_name: 'ckpt_name',
        widget_type: 'combo',
        is_favorited: true,
        source: 'right_side_panel',
      })

      expect(hoisted.mockCapture).toHaveBeenCalledWith(
        TelemetryEvents.WIDGET_FAVORITE_TOGGLED,
        {
          node_type: 'CheckpointLoaderSimple',
          widget_name: 'ckpt_name',
          widget_type: 'combo',
          is_favorited: true,
          source: 'right_side_panel',
        },
      )
    })

    it('captures prompt editor experiment events with the arm', async () => {
      const provider = createProvider()
      await vi.dynamicImportSettled()
      const opened = {
        surface: 'panel' as const,
        trigger: 'expand_button' as const,
        '$feature/prompt-editor-surface': 'panel' as const,
      }
      const closed = {
        ...opened,
        end_reason: 'close' as const,
        duration_ms: 1200,
        input_count: 4,
        node_switch_count: 2,
      }

      provider.trackPromptEditorExposure({
        variant: 'panel',
        '$feature/prompt-editor-surface': 'panel',
      })
      provider.trackPromptEditorOpened(opened)
      provider.trackPromptEditorClosed(closed)

      expect(hoisted.mockCapture).toHaveBeenCalledWith(
        TelemetryEvents.PROMPT_EDITOR_EXPOSURE,
        { variant: 'panel', '$feature/prompt-editor-surface': 'panel' },
      )
      expect(hoisted.mockCapture).toHaveBeenCalledWith(
        TelemetryEvents.PROMPT_EDITOR_OPENED,
        opened,
      )
      expect(hoisted.mockCapture).toHaveBeenCalledWith(
        TelemetryEvents.PROMPT_EDITOR_CLOSED,
        closed,
      )
    })

    it('captures begin_checkout with intent metadata', async () => {
      const provider = createProvider()
      await vi.dynamicImportSettled()

      provider.trackBeginCheckout({
        user_id: 'user-1',
        tier: 'pro',
        cycle: 'monthly',
        checkout_type: 'new',
        payment_intent_source: 'subscribe_to_run',
      })

      expect(hoisted.mockCapture).toHaveBeenCalledWith(
        TelemetryEvents.BEGIN_CHECKOUT,
        {
          user_id: 'user-1',
          tier: 'pro',
          cycle: 'monthly',
          checkout_type: 'new',
          payment_intent_source: 'subscribe_to_run',
        },
      )
    })

    it('captures add-credit clicks with their source', async () => {
      const provider = createProvider()
      await vi.dynamicImportSettled()

      provider.trackAddApiCreditButtonClicked({ source: 'credits_panel' })

      expect(hoisted.mockCapture).toHaveBeenCalledWith(
        TelemetryEvents.ADD_API_CREDIT_BUTTON_CLICKED,
        { source: 'credits_panel' },
      )
    })

    it('captures share attribution events', async () => {
      const provider = createProvider()
      await vi.dynamicImportSettled()

      provider.trackShareLinkOpened({
        share_id: 'share-1',
        is_authenticated: true,
        view_mode: 'graph',
        is_app_mode: false,
      })
      provider.trackShareFlow({
        step: 'link_created',
        source: 'app_mode',
        share_id: 'share-1',
        view_mode: 'app',
        is_app_mode: true,
      })
      provider.trackSharedWorkflowRun({
        job_id: 'job-1',
        share_id: 'share-1',
        view_mode: 'app',
        is_app_mode: true,
      })

      expect(hoisted.mockCapture).toHaveBeenCalledWith(
        TelemetryEvents.SHARE_LINK_OPENED,
        {
          share_id: 'share-1',
          is_authenticated: true,
          view_mode: 'graph',
          is_app_mode: false,
        },
      )
      expect(hoisted.mockCapture).toHaveBeenCalledWith(
        TelemetryEvents.SHARE_FLOW,
        {
          step: 'link_created',
          source: 'app_mode',
          share_id: 'share-1',
          view_mode: 'app',
          is_app_mode: true,
        },
      )
      expect(hoisted.mockCapture).toHaveBeenCalledWith(
        TelemetryEvents.SHARED_WORKFLOW_RUN,
        {
          job_id: 'job-1',
          share_id: 'share-1',
          view_mode: 'app',
          is_app_mode: true,
        },
      )
    })

    it('captures search queries with surface, query, length, and result count', async () => {
      const provider = createProvider()
      await vi.dynamicImportSettled()

      provider.trackSearchQuery({
        surface: 'node_sidebar',
        query: 'sampler',
        query_length: 7,
        result_count: 3,
        has_results: true,
      })

      expect(hoisted.mockCapture).toHaveBeenCalledWith(
        TelemetryEvents.SEARCH_QUERY,
        {
          surface: 'node_sidebar',
          query: 'sampler',
          query_length: 7,
          result_count: 3,
          has_results: true,
        },
      )
    })

    it('sets first_auth_at on new-user auth', async () => {
      const provider = createProvider()
      await vi.dynamicImportSettled()

      provider.trackAuth({
        method: 'google',
        is_new_user: true,
        user_id: 'user-123',
      })

      expect(hoisted.mockIdentify).toHaveBeenCalledWith(
        'user-123',
        undefined,
        expect.objectContaining({
          first_auth_at: expect.any(String),
        }),
      )
      expect(hoisted.mockCapture).toHaveBeenCalledWith(
        TelemetryEvents.USER_AUTH_COMPLETED,
        {
          method: 'google',
          is_new_user: true,
          user_id: 'user-123',
        },
      )
    })

    it('does not set first_auth_at on returning-user auth', async () => {
      const provider = createProvider()
      await vi.dynamicImportSettled()

      provider.trackAuth({
        method: 'google',
        is_new_user: false,
        user_id: 'user-123',
      })

      expect(hoisted.mockIdentify).not.toHaveBeenCalled()
      expect(hoisted.mockCapture).toHaveBeenCalledWith(
        TelemetryEvents.USER_AUTH_COMPLETED,
        {
          method: 'google',
          is_new_user: false,
          user_id: 'user-123',
        },
      )
    })

    it('flushes queued first_auth_at before queued auth event', async () => {
      const provider = createProvider()

      provider.trackAuth({
        method: 'google',
        is_new_user: true,
        user_id: 'user-123',
      })

      expect(hoisted.mockIdentify).not.toHaveBeenCalled()
      expect(hoisted.mockCapture).not.toHaveBeenCalled()

      await vi.dynamicImportSettled()

      expect(hoisted.mockIdentify).toHaveBeenCalledWith(
        'user-123',
        undefined,
        expect.objectContaining({
          first_auth_at: expect.any(String),
        }),
      )
      expect(hoisted.mockCapture).toHaveBeenCalledWith(
        TelemetryEvents.USER_AUTH_COMPLETED,
        {
          method: 'google',
          is_new_user: true,
          user_id: 'user-123',
        },
      )
      expect(hoisted.mockIdentify.mock.invocationCallOrder[0]).toBeLessThan(
        hoisted.mockCapture.mock.invocationCallOrder[0],
      )
    })

    it('queues events before initialization and flushes after', async () => {
      const provider = createProvider()

      provider.trackUserLoggedIn()
      expect(hoisted.mockCapture).not.toHaveBeenCalled()

      await vi.dynamicImportSettled()

      expect(hoisted.mockCapture).toHaveBeenCalledWith(
        TelemetryEvents.USER_LOGGED_IN,
        {},
      )
    })

    it('captures compare slider events and their metadata', async () => {
      const provider = createProvider()
      await vi.dynamicImportSettled()

      provider.trackAgentCompareShown({ kind: 'upscale', surface: 'chat' })
      provider.trackAgentCompareDragged({ kind: 'edit', surface: 'chat' })
      provider.trackAgentCompareInspected({
        kind: 'edit',
        surface: 'chat',
        max_zoom_bucket: '2-4',
      })

      expect(hoisted.mockCapture).toHaveBeenCalledWith(
        TelemetryEvents.AGENT_COMPARE_SHOWN,
        { kind: 'upscale', surface: 'chat' },
      )
      expect(hoisted.mockCapture).toHaveBeenCalledWith(
        TelemetryEvents.AGENT_COMPARE_DRAGGED,
        { kind: 'edit', surface: 'chat' },
      )
      expect(hoisted.mockCapture).toHaveBeenCalledWith(
        TelemetryEvents.AGENT_COMPARE_INSPECTED,
        { kind: 'edit', surface: 'chat', max_zoom_bucket: '2-4' },
      )
    })

    it('captures a close_button agent panel close through the normal queue', async () => {
      const provider = createProvider()
      await vi.dynamicImportSettled()

      provider.trackAgentPanelClosed({
        source: 'close_button',
        open_duration_ms: 5000,
      })

      expect(hoisted.mockCapture).toHaveBeenCalledWith(
        TelemetryEvents.AGENT_PANEL_CLOSED,
        { source: 'close_button', open_duration_ms: 5000 },
      )
    })

    it('captures a pagehide agent panel close with an immediate sendBeacon send', async () => {
      const provider = createProvider()
      await vi.dynamicImportSettled()

      provider.trackAgentPanelClosed({
        source: 'pagehide',
        open_duration_ms: 5000,
      })

      expect(hoisted.mockCapture).toHaveBeenCalledWith(
        TelemetryEvents.AGENT_PANEL_CLOSED,
        { source: 'pagehide', open_duration_ms: 5000 },
        { transport: 'sendBeacon', send_instantly: true },
      )
    })

    it('captures a pagehide prompt editor close with an immediate sendBeacon send', async () => {
      const provider = createProvider()
      await vi.dynamicImportSettled()
      const closed = {
        surface: 'panel',
        trigger: 'expand_button',
        end_reason: 'pagehide',
        duration_ms: 5000,
        input_count: 2,
        node_switch_count: 1,
      } as const

      provider.trackPromptEditorClosed(closed)

      expect(hoisted.mockCapture).toHaveBeenCalledWith(
        TelemetryEvents.PROMPT_EDITOR_CLOSED,
        closed,
        { transport: 'sendBeacon', send_instantly: true },
      )
    })

    it('drops a pagehide agent panel close before PostHog has initialized', async () => {
      const provider = createProvider()

      provider.trackAgentPanelClosed({
        source: 'pagehide',
        open_duration_ms: 5000,
      })

      await vi.dynamicImportSettled()

      expect(hoisted.mockCapture).not.toHaveBeenCalled()
    })
  })

  describe('disabled events', () => {
    it('does not capture default disabled events', async () => {
      const provider = createProvider()
      await vi.dynamicImportSettled()

      provider.trackWorkflowOpened({
        missing_node_count: 0,
        missing_node_types: [],
      })

      expect(hoisted.mockCapture).not.toHaveBeenCalled()
    })

    it('captures events not in the disabled list', async () => {
      const provider = createProvider()
      await vi.dynamicImportSettled()

      provider.trackMonthlySubscriptionSucceeded()

      expect(hoisted.mockCapture).toHaveBeenCalledWith(
        TelemetryEvents.MONTHLY_SUBSCRIPTION_SUCCEEDED,
        {},
      )
    })

    it('captures enabled funnel events by default', async () => {
      const provider = createProvider()
      await vi.dynamicImportSettled()

      provider.trackSettingChanged({ setting_id: 'theme' })
      provider.trackTemplateFilterChanged({
        selected_models: [],
        selected_use_cases: [],
        selected_runs_on: [],
        sort_by: 'default',
        filtered_count: 1,
        total_count: 2,
      })
      provider.trackUiButtonClicked({
        button_id: 'sidebar_settings_button_clicked',
        element_group: 'sidebar',
      })

      expect(hoisted.mockCapture).toHaveBeenCalledWith(
        TelemetryEvents.SETTING_CHANGED,
        { setting_id: 'theme' },
      )
      expect(hoisted.mockCapture).toHaveBeenCalledWith(
        TelemetryEvents.TEMPLATE_FILTER_CHANGED,
        {
          selected_models: [],
          selected_use_cases: [],
          selected_runs_on: [],
          sort_by: 'default',
          filtered_count: 1,
          total_count: 2,
        },
      )
      expect(hoisted.mockCapture).toHaveBeenCalledWith(
        TelemetryEvents.UI_BUTTON_CLICKED,
        {
          button_id: 'sidebar_settings_button_clicked',
          element_group: 'sidebar',
        },
      )
    })

    it('captures shell layout snapshots', async () => {
      const provider = createProvider()
      await vi.dynamicImportSettled()

      const shellLayoutMetadata = {
        view_mode: 'graph',
        is_app_mode: false,
        dock_state: 'floating',
        actionbar_position: 'Top',
        active_sidebar_tab: 'node-library',
        right_side_panel_open: true,
        bottom_panel_open: false,
        open_workflow_tabs: 2,
      } as const

      provider.trackShellLayout(shellLayoutMetadata)

      expect(hoisted.mockCapture).toHaveBeenCalledWith(
        TelemetryEvents.SHELL_LAYOUT,
        shellLayoutMetadata,
      )
    })

    it.for<
      [
        OnboardingTourStage,
        (typeof TelemetryEvents)[keyof typeof TelemetryEvents],
      ]
    >([
      ['started', TelemetryEvents.ONBOARDING_TOUR_STARTED],
      ['step_shown', TelemetryEvents.ONBOARDING_TOUR_STEP_SHOWN],
      ['completed', TelemetryEvents.ONBOARDING_TOUR_COMPLETED],
      ['skipped', TelemetryEvents.ONBOARDING_TOUR_SKIPPED],
    ])(
      'maps onboarding tour stage %s to %s',
      async ([stage, expectedEvent]) => {
        const provider = createProvider()
        await vi.dynamicImportSettled()

        const metadata = {
          tour: 'appMode',
          step_count: 6,
          step_number: 2,
          coach_id: 'app-run-button',
        } as const

        provider.trackOnboardingTour(stage, metadata)

        expect(hoisted.mockCapture).toHaveBeenCalledWith(
          expectedEvent,
          metadata,
        )
      },
    )
  })

  describe('survey tracking', () => {
    it('sets user properties on survey submission', async () => {
      const provider = createProvider()
      await vi.dynamicImportSettled()

      const responses = { familiarity: 'beginner', industry: 'tech' }
      provider.trackSurvey('submitted', responses)

      expect(hoisted.mockCapture).toHaveBeenCalledWith(
        TelemetryEvents.USER_SURVEY_SUBMITTED,
        expect.objectContaining({ familiarity: 'beginner' }),
      )
      expect(hoisted.mockPeopleSet).toHaveBeenCalled()
    })

    it('does not set user properties on survey opened', async () => {
      const provider = createProvider()
      await vi.dynamicImportSettled()

      provider.trackSurvey('opened')

      expect(hoisted.mockCapture).toHaveBeenCalledWith(
        TelemetryEvents.USER_SURVEY_OPENED,
        {},
      )
      expect(hoisted.mockPeopleSet).not.toHaveBeenCalled()
    })
  })

  describe('logout', () => {
    it('registers onUserLogout watcher after init', async () => {
      createProvider()
      await vi.dynamicImportSettled()

      expect(useCurrentUser().onUserLogout).toHaveBeenCalledOnce()
    })

    it('calls posthog.reset(true) when the watcher fires', async () => {
      createProvider()
      await vi.dynamicImportSettled()

      const callback = vi.mocked(useCurrentUser().onUserLogout).mock.calls[0][0]
      callback()

      expect(hoisted.mockPosthogReset).toHaveBeenCalledWith(true)
    })

    it('preserves desktop attribution after a clean-URL reload and logout', async () => {
      const persisted = mockPostHogPersistence()
      setLocation('?utm_source=comfy.desktop&desktop_device_id=device-abc')
      createProvider()
      await vi.dynamicImportSettled()

      setLocation('')
      createProvider()
      await vi.dynamicImportSettled()
      persisted.set('previous_user_property', 'must not survive logout')
      const logout = vi.mocked(useCurrentUser().onUserLogout).mock.calls[1][0]
      logout()

      const result = runBeforeSend({
        uuid: 'after-logout',
        event: '$pageview',
        properties: Object.fromEntries(persisted),
      })
      assert.exists(result)
      expect(result.properties).toEqual({
        client: 'web',
        deployment: 'cloud',
        frontend_version: __COMFYUI_FRONTEND_VERSION__,
        frontend_commit: __COMFYUI_FRONTEND_COMMIT__,
        source_app: 'desktop',
        desktop_device_id: 'device-abc',
      })
    })

    it.for([
      {
        source: 'desktop',
        deviceId: 'saved-device',
        expected: { source_app: 'desktop', desktop_device_id: 'saved-device' },
      },
      {
        source: 'desktop',
        deviceId: undefined,
        expected: { source_app: 'desktop' },
      },
      { source: 'desktop', deviceId: '', expected: { source_app: 'desktop' } },
      { source: 'desktop', deviceId: 123, expected: { source_app: 'desktop' } },
      { source: 'web', deviceId: 'saved-device', expected: {} },
      { source: undefined, deviceId: 'saved-device', expected: {} },
    ])(
      'restores only valid persisted attribution: $source / $deviceId',
      async ({ source, deviceId, expected }) => {
        const persisted = mockPostHogPersistence({
          source_app: source,
          desktop_device_id: deviceId,
        })
        createProvider()
        await vi.dynamicImportSettled()

        const logout = vi.mocked(useCurrentUser().onUserLogout).mock.calls[0][0]
        logout()

        expect(Object.fromEntries(persisted)).toEqual(expected)
      },
    )

    it.for([
      {
        search: '?utm_source=comfy.desktop&desktop_device_id=new-device',
        expected: { source_app: 'desktop', desktop_device_id: 'new-device' },
      },
      {
        search: '?utm_source=comfy.desktop',
        expected: { source_app: 'desktop' },
      },
    ])(
      'prefers a new desktop entry URL over persisted attribution: $search',
      async ({ search, expected }) => {
        const persisted = mockPostHogPersistence({
          source_app: 'desktop',
          desktop_device_id: 'old-device',
        })
        setLocation(search)
        createProvider()
        await vi.dynamicImportSettled()

        expect(Object.fromEntries(persisted)).toEqual(expected)

        const logout = vi.mocked(useCurrentUser().onUserLogout).mock.calls[0][0]
        logout()

        expect(Object.fromEntries(persisted)).toEqual(expected)
      },
    )

    it('does not register anything on logout for non-desktop visitors', async () => {
      createProvider()
      await vi.dynamicImportSettled()

      const callback = vi.mocked(useCurrentUser().onUserLogout).mock.calls[0][0]
      callback()

      expect(hoisted.mockRegister).not.toHaveBeenCalled()
    })

    it('does not register the watcher before init resolves', () => {
      createProvider()

      expect(useCurrentUser().onUserLogout).not.toHaveBeenCalled()
      expect(hoisted.mockPosthogReset).not.toHaveBeenCalled()
    })
  })

  describe('page view', () => {
    it('captures legacy page view event with page_name property', async () => {
      const provider = createProvider()
      await vi.dynamicImportSettled()

      provider.trackPageView('workflow_editor')

      expect(hoisted.mockCapture).toHaveBeenCalledWith(
        TelemetryEvents.PAGE_VIEW,
        { page_name: 'workflow_editor' },
      )
      expect(hoisted.mockCapture).not.toHaveBeenCalledWith(
        '$pageview',
        expect.anything(),
      )
    })

    it('forwards additional metadata to legacy page view event', async () => {
      const provider = createProvider()
      await vi.dynamicImportSettled()

      provider.trackPageView('workflow_editor', {
        path: '/workflows/123',
      })

      expect(hoisted.mockCapture).toHaveBeenCalledWith(
        TelemetryEvents.PAGE_VIEW,
        { page_name: 'workflow_editor', path: '/workflows/123' },
      )
    })

    it('queues legacy page view event before initialization', async () => {
      const provider = createProvider()

      provider.trackPageView('workflow_editor')
      expect(hoisted.mockCapture).not.toHaveBeenCalled()

      await vi.dynamicImportSettled()

      expect(hoisted.mockCapture).toHaveBeenCalledWith(
        TelemetryEvents.PAGE_VIEW,
        { page_name: 'workflow_editor' },
      )
    })
  })

  describe('before_send', () => {
    const enrollment = {
      user_id: 'user-before',
      workspace_id: 'workspace-a',
      group_key: '["user-before","workspace-a"]',
      variant: 'generic' as const,
      canvas_state: 'empty' as const,
      copy_locale: 'en',
    }

    beforeEach(() => {
      hoisted.mockCapture.mockImplementation((event, properties) => ({
        uuid: 'accepted',
        event,
        properties,
      }))
    })

    const captureFailures = [
      { failure: 'filtered', capture: () => undefined },
      {
        failure: 'throws',
        capture: () => {
          throw new Error('capture failed')
        },
      },
    ]

    it.for(captureFailures)(
      'allows enrollment retry after immediate $failure capture',
      async ({ capture }) => {
        const provider = createProvider()
        await vi.dynamicImportSettled()
        hoisted.mockCapture.mockImplementationOnce(capture)
        expect(await provider.trackProactiveGreetingEnrolled(enrollment)).toBe(
          false,
        )
        expect(await provider.trackProactiveGreetingEnrolled(enrollment)).toBe(
          true,
        )
        expect(await provider.trackProactiveGreetingEnrolled(enrollment)).toBe(
          true,
        )
        expect(hoisted.mockCapture).toHaveBeenCalledTimes(2)
        expect(hoisted.mockCapture).toHaveBeenLastCalledWith(
          TelemetryEvents.EXPERIMENT_EXPOSURE,
          expect.objectContaining({
            $groups: { user_workspace: enrollment.group_key },
            copy_locale: 'en',
          }),
        )
      },
    )

    it('waits for initialization before deciding whether to admit exposure', async () => {
      const provider = createProvider()
      const admission = provider.trackProactiveGreetingEnrolled(enrollment)
      expect(hoisted.mockCapture).not.toHaveBeenCalled()
      await vi.dynamicImportSettled()

      await expect(admission).resolves.toBe(true)
      expect(await provider.trackProactiveGreetingEnrolled(enrollment)).toBe(
        true,
      )
      expect(hoisted.mockCapture).toHaveBeenCalledOnce()
      expect(hoisted.mockCapture).toHaveBeenCalledWith(
        TelemetryEvents.EXPERIMENT_EXPOSURE,
        expect.objectContaining({
          $groups: { user_workspace: enrollment.group_key },
        }),
      )
    })

    it('drops an exposure cancelled while initialization is pending', async () => {
      const provider = createProvider()
      const controller = new AbortController()
      const admission = provider.trackProactiveGreetingEnrolled(
        enrollment,
        controller.signal,
      )
      controller.abort()
      await vi.dynamicImportSettled()

      await expect(admission).resolves.toBe(false)
      expect(hoisted.mockCapture).not.toHaveBeenCalled()
    })

    it('rejects enrollment while disabled even for an already enrolled pair', async () => {
      const provider = createProvider()
      await vi.dynamicImportSettled()
      expect(await provider.trackProactiveGreetingEnrolled(enrollment)).toBe(
        true,
      )
      hoisted.mockCapture.mockClear()
      useRemoteConfigStore().acceptConfig(
        { telemetry_disabled_events: [TelemetryEvents.EXPERIMENT_EXPOSURE] },
        false,
      )
      await nextTick()
      expect(await provider.trackProactiveGreetingEnrolled(enrollment)).toBe(
        false,
      )
      expect(hoisted.mockCapture).not.toHaveBeenCalled()
      useRemoteConfigStore().acceptConfig(
        { telemetry_disabled_events: [] },
        false,
      )
      await nextTick()
      expect(await provider.trackProactiveGreetingEnrolled(enrollment)).toBe(
        true,
      )
      expect(hoisted.mockCapture).not.toHaveBeenCalled()
    })

    it('rejects an already enrolled pair after SDK opt-out', async () => {
      const provider = createProvider()
      await vi.dynamicImportSettled()
      expect(await provider.trackProactiveGreetingEnrolled(enrollment)).toBe(
        true,
      )

      hoisted.mockHasOptedOutCapturing.mockReturnValue(true)
      expect(await provider.trackProactiveGreetingEnrolled(enrollment)).toBe(
        false,
      )
      expect(hoisted.mockCapture).toHaveBeenCalledOnce()
    })

    it('drops unqualified proactive flag reads but preserves other experiment exposures', async () => {
      createProvider()
      await vi.dynamicImportSettled()
      for (const event of ['$feature_flag_called', '$experiment_exposure']) {
        expect(
          runBeforeSend({
            uuid: 'auto',
            event,
            properties: {
              $feature_flag: 'agent-proactive-greeting-v1',
              $feature_flag_response: 'generic',
            },
          }),
        ).toBeNull()
      }
      expect(
        runBeforeSend({
          uuid: 'other',
          event: '$experiment_exposure',
          properties: { $feature_flag: 'another-experiment' },
        }),
      ).not.toBeNull()
      const send = runBeforeSend({
        uuid: 'ordinary',
        event: 'app:agent_message_sent',
        properties: { '$feature/agent-proactive-greeting-v1': 'generic' },
      })
      expect(send?.properties).not.toHaveProperty(
        '$feature/agent-proactive-greeting-v1',
      )
    })

    it('enrolls each pair once and pins delayed sends to the originating user', async () => {
      const provider = createProvider()
      await vi.dynamicImportSettled()
      const context = {
        user_id: 'user-before',
        workspace_id: 'workspace-a',
        group_key: '["user-before","workspace-a"]',
        variant: 'generic' as const,
      }
      await provider.trackProactiveGreetingEnrolled({
        ...context,
        canvas_state: 'empty',
      })
      await provider.trackProactiveGreetingEnrolled({
        ...context,
        canvas_state: 'empty',
      })
      await provider.trackProactiveGreetingEnrolled({
        ...context,
        canvas_state: 'workflow',
      })
      const exposures = hoisted.mockCapture.mock.calls.filter(
        ([event]) => event === TelemetryEvents.EXPERIMENT_EXPOSURE,
      )
      expect(exposures).toHaveLength(1)
      expect(exposures[0][1]).toEqual(
        expect.objectContaining({
          distinct_id: 'user-before',
          $feature_flag: 'agent-proactive-greeting-v1',
          $feature_flag_response: 'generic',
          $groups: { user_workspace: context.group_key },
          canvas_state: 'empty',
        }),
      )
      expect(
        runBeforeSend({
          uuid: 'enrolled',
          event: exposures[0][0],
          properties: exposures[0][1],
        }),
      ).not.toBeNull()
      const onResolved = vi
        .mocked(useCurrentUser().onUserResolved)
        .mock.calls.at(-1)?.[0]
      assert.exists(onResolved)
      onResolved({ id: 'user-after' })
      expect(hoisted.mockIdentify).toHaveBeenLastCalledWith('user-after')
      provider.trackAgentMessageSent({
        attachment_count: 0,
        node_tag_count: 0,
        thread_id: null,
        workflow_id: null,
        client_message_id: 'send-before',
        input_method: 'typed',
        starter_prompt_id: null,
        starter_prompt_click_id: null,
        skill_count: 0,
        canvas_stale_cause: null,
        canvas_node_count: null,
        canvas_live_node_count: null,
        canvas_cleared_since_last_send: false,
        proactive_greeting: context,
      })
      expect(hoisted.mockCapture).toHaveBeenLastCalledWith(
        TelemetryEvents.AGENT_MESSAGE_SENT,
        expect.objectContaining({
          distinct_id: 'user-before',
          workspace_id: 'workspace-a',
          $groups: { user_workspace: context.group_key },
          '$feature/agent-proactive-greeting-v1': 'generic',
        }),
      )
      expect(hoisted.mockIdentify).toHaveBeenLastCalledWith('user-after')
      await provider.trackProactiveGreetingEnrolled({
        ...context,
        workspace_id: 'workspace-b',
        group_key: '["user-before","workspace-b"]',
        canvas_state: 'workflow',
      })
      expect(
        hoisted.mockCapture.mock.calls.filter(
          ([event]) => event === TelemetryEvents.EXPERIMENT_EXPOSURE,
        ),
      ).toHaveLength(2)
    })
    it('preserves dropped events through the callback chain', async () => {
      createProvider()
      await vi.dynamicImportSettled()

      expect(runBeforeSend(null)).toBeNull()
    })

    it('strips PII keys from event properties, $set, and $set_once', async () => {
      createProvider()
      await vi.dynamicImportSettled()

      const event = {
        uuid: 'test',
        event: 'test',
        properties: {
          email: 'props@example.com',
          prompt: 'hello',
          user_email: 'props_user@example.com',
          $email: 'props_posthog@example.com',
          method: 'google',
        },
        $set: {
          email: 'set@example.com',
          user_email: 'set_user@example.com',
          $email: 'set_posthog@example.com',
          name: 'keep me',
        },
        $set_once: {
          email: 'set_once@example.com',
          plan: 'free',
        },
      }

      const result = runBeforeSend(event)
      assert.exists(result)

      // event.properties — all four PII keys stripped, non-PII preserved
      expect(result.properties).not.toHaveProperty('email')
      expect(result.properties).not.toHaveProperty('prompt')
      expect(result.properties).not.toHaveProperty('user_email')
      expect(result.properties).not.toHaveProperty('$email')
      expect(result.properties).toHaveProperty('method', 'google')

      // event.$set — PII stripped, non-PII preserved
      // posthog.identify(id, { email }) lands here, not in properties
      expect(result.$set).not.toHaveProperty('email')
      expect(result.$set).not.toHaveProperty('user_email')
      expect(result.$set).not.toHaveProperty('$email')
      expect(result.$set).toHaveProperty('name', 'keep me')

      // event.$set_once — PII stripped, non-PII preserved
      expect(result.$set_once).not.toHaveProperty('email')
      expect(result.$set_once).toHaveProperty('plan', 'free')
    })

    it('redacts the invite token in URL properties and keeps the rest of the query', async () => {
      createProvider()
      await vi.dynamicImportSettled()

      const loginUrl = 'https://cloud.comfy.org/cloud/login'
      const result = runBeforeSend({
        uuid: 'test',
        event: '$pageview',
        properties: {
          $current_url: `${loginUrl}?previousFullPath=%252F%253Finvite%253Dabc`,
          utm_source: 'google',
        },
        $set: { $current_url: `${loginUrl}?utm_source=google&invite=abc` },
        $set_once: { $initial_current_url: `${loginUrl}?invite=abc#top` },
      })
      assert.exists(result)

      expect(result.properties).toMatchObject({
        $current_url: `${loginUrl}?previousFullPath=%252F%253Finvite%253D[redacted]`,
        utm_source: 'google',
      })
      expect(result.$set).toEqual({
        $current_url: `${loginUrl}?utm_source=google&invite=[redacted]`,
      })
      expect(result.$set_once).toEqual({
        $initial_current_url: `${loginUrl}?invite=[redacted]#top`,
      })
    })

    it('strips the retired starter prompt flag while preserving other flags', async () => {
      createProvider()
      await vi.dynamicImportSettled()

      const result = runBeforeSend({
        uuid: 'test',
        event: TelemetryEvents.AGENT_MESSAGE_SENT,
        properties: {
          '$feature/agent-starter-prompt-set': 'test',
          '$feature/another-experiment': 'control',
        },
      })
      assert.exists(result)

      expect(result.properties).not.toHaveProperty(
        '$feature/agent-starter-prompt-set',
      )
      expect(result.properties).toHaveProperty(
        '$feature/another-experiment',
        'control',
      )
    })

    it.for([
      { remote: { maskAllInputs: true }, recordBody: false },
      { remote: { maskAllInputs: true, recordBody: true }, recordBody: true },
    ])(
      'records request bodies in replay only when remote config asks: $recordBody',
      async ({ remote, recordBody }) => {
        useRemoteConfigStore().acceptConfig(
          {
            posthog_project_token: 'phc_test_token',
            posthog_config: { session_recording: remote },
          },
          false,
        )

        createProvider()
        await vi.dynamicImportSettled()

        expect(
          hoisted.mockInit.mock.calls[0][1]?.session_recording,
        ).toMatchObject({ maskAllInputs: true, recordBody })
      },
    )

    it('remoteConfig.posthog_config cannot override before_send (PII stripping)', async () => {
      const remoteBefore_send = vi.fn()
      useRemoteConfigStore().acceptConfig(
        {
          posthog_project_token: 'phc_test_token',
          posthog_config: {
            before_send: remoteBefore_send,
          },
        },
        false,
      )

      createProvider()
      await vi.dynamicImportSettled()

      const initConfig = hoisted.mockInit.mock.calls[0][1]
      assert.exists(initConfig)

      expect(initConfig.before_send).not.toContain(remoteBefore_send)
    })
  })
})
