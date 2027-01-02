import type {
  BillingTelemetryEvent,
  CheckoutJourneyTelemetryEvent,
} from '@comfyorg/account-core/billing'
import { TelemetryRegistry } from '@comfyorg/telemetry/TelemetryRegistry'
import type {
  AgentConsentResolvedMetadata,
  AgentConsentShownMetadata,
  AgentCreditUsageExposureMetadata,
  AgentStarterPromptPersonalizationMetadata,
  AgentCreditTransitionNoticeMetadata,
  AgentEntryButtonClickedMetadata,
  AgentErrorMetadata,
  AgentFreeUseExposureMetadata,
  AgentFreeUseNoticeMetadata,
  AgentMessageFeedbackMetadata,
  AgentMessageSentMetadata,
  AgentNodeTaggedMetadata,
  AgentOnboardingStepMetadata,
  AgentPanelClosedMetadata,
  AgentPanelOpenedMetadata,
  AgentPaywallCtaMetadata,
  AgentPaywallShownMetadata,
  AgentSkillSavedMetadata,
  AgentSkillSelectedMetadata,
  AgentStarterPromptClickedMetadata,
  AgentWorkflowAppliedMetadata,
  ProactiveGreetingEnrolledMetadata,
  TelemetryProvider,
} from '@comfyorg/telemetry/types'
import { describe, expect, expectTypeOf, it, vi } from 'vitest'

type AgentDispatchMethod = keyof TelemetryProvider & `trackAgent${string}`

describe('TelemetryRegistry', () => {
  it('reports whether the enrollment provider admitted the exposure', async () => {
    const registry = new TelemetryRegistry()
    const metadata: ProactiveGreetingEnrolledMetadata = {
      user_id: 'user',
      workspace_id: 'workspace',
      group_key: '["user","workspace"]',
      variant: 'generic',
      canvas_state: 'empty',
    }
    await expect(
      registry.trackProactiveGreetingEnrolled(metadata),
    ).resolves.toBe(false)

    const trackProactiveGreetingEnrolled = vi
      .fn<NonNullable<TelemetryProvider['trackProactiveGreetingEnrolled']>>()
      .mockResolvedValueOnce(true)
      .mockRejectedValueOnce(new Error('provider unavailable'))
    registry.registerProvider({ trackProactiveGreetingEnrolled })

    await expect(
      registry.trackProactiveGreetingEnrolled(metadata),
    ).resolves.toBe(true)
    expect(trackProactiveGreetingEnrolled).toHaveBeenCalledExactlyOnceWith(
      metadata,
    )
    await expect(
      registry.trackProactiveGreetingEnrolled(metadata),
    ).resolves.toBe(false)
  })

  it('dispatches feature flag evaluations to supporting providers', () => {
    const trackFeatureFlagEvaluation = vi.fn()
    const registry = new TelemetryRegistry()
    registry.registerProvider({ trackFeatureFlagEvaluation })
    registry.registerProvider({})

    registry.trackFeatureFlagEvaluation('signup_turnstile', 'shadow')

    expect(trackFeatureFlagEvaluation).toHaveBeenCalledExactlyOnceWith(
      'signup_turnstile',
      'shadow',
    )
  })

  it('dispatches trackSearchQuery to every registered provider', () => {
    const a: TelemetryProvider = { trackSearchQuery: vi.fn() }
    const b: TelemetryProvider = { trackSearchQuery: vi.fn() }
    const registry = new TelemetryRegistry()
    registry.registerProvider(a)
    registry.registerProvider(b)

    registry.trackSearchQuery({
      surface: 'templates',
      query: 'flux',
      query_length: 4,
      result_count: 3,
      has_results: true,
    })

    const payload = {
      surface: 'templates',
      query: 'flux',
      query_length: 4,
      result_count: 3,
      has_results: true,
    }
    expect(a.trackSearchQuery).toHaveBeenCalledExactlyOnceWith(payload)
    expect(b.trackSearchQuery).toHaveBeenCalledExactlyOnceWith(payload)
  })

  it('dispatches trackBeginCheckout with intent metadata to every provider', () => {
    const a: TelemetryProvider = { trackBeginCheckout: vi.fn() }
    const b: TelemetryProvider = {}
    const registry = new TelemetryRegistry()
    registry.registerProvider(a)
    registry.registerProvider(b)

    const metadata = {
      user_id: 'user-1',
      tier: 'pro' as const,
      cycle: 'monthly' as const,
      checkout_type: 'new' as const,
      payment_intent_source: 'subscribe_to_run' as const,
    }
    registry.trackBeginCheckout(metadata)

    expect(a.trackBeginCheckout).toHaveBeenCalledExactlyOnceWith(metadata)
  })

  it('dispatches trackAuthFailed to every registered provider', () => {
    const a: TelemetryProvider = { trackAuthFailed: vi.fn() }
    const b: TelemetryProvider = { trackAuthFailed: vi.fn() }
    const registry = new TelemetryRegistry()
    registry.registerProvider(a)
    registry.registerProvider(b)

    const payload = {
      error_code: 'auth/user-not-found',
      auth_action: 'email_sign_in' as const,
    }
    registry.trackAuthFailed(payload)

    expect(a.trackAuthFailed).toHaveBeenCalledExactlyOnceWith(payload)
    expect(b.trackAuthFailed).toHaveBeenCalledExactlyOnceWith(payload)
  })

  it('dispatches an SSO event to every provider that records it', () => {
    const a: TelemetryProvider = { trackSsoEvent: vi.fn() }
    const b: TelemetryProvider = {}
    const registry = new TelemetryRegistry()
    registry.registerProvider(a)
    registry.registerProvider(b)

    const event = {
      name: 'app:sso_continue_clicked',
      properties: { surface: 'cloud_app', flow_id: 'flow-1' },
    } as const
    registry.trackSsoEvent(event)

    expect(a.trackSsoEvent).toHaveBeenCalledExactlyOnceWith(event)
  })

  it('dispatches a Run on Cloud event to every provider that records it', () => {
    const a: TelemetryProvider = { trackRunOnCloudEvent: vi.fn() }
    const b: TelemetryProvider = {}
    const registry = new TelemetryRegistry()
    registry.registerProvider(a)
    registry.registerProvider(b)

    const event = {
      name: 'app:run_on_cloud_save_first_blocked',
      properties: { action: 'copy_prompt', reason: 'unsaved' },
    } as const
    registry.trackRunOnCloudEvent(event)

    expect(a.trackRunOnCloudEvent).toHaveBeenCalledExactlyOnceWith(event)
  })

  it('dispatches a custom deployment event to every provider that records it', () => {
    const a: TelemetryProvider = { trackCustomDeploymentEvent: vi.fn() }
    const b: TelemetryProvider = {}
    const registry = new TelemetryRegistry()
    registry.registerProvider(a)
    registry.registerProvider(b)

    const event = {
      name: 'platform:deployment_link_clicked',
      properties: { kind: 'manage_deployments', workspace_id: 'ws-1' },
    } as const
    registry.trackCustomDeploymentEvent(event)

    expect(a.trackCustomDeploymentEvent).toHaveBeenCalledExactlyOnceWith(event)
  })

  it('dispatches a projects event to every provider that records it', () => {
    const a: TelemetryProvider = { trackProjectsEvent: vi.fn() }
    const b: TelemetryProvider = {}
    const registry = new TelemetryRegistry()
    registry.registerProvider(a)
    registry.registerProvider(b)

    const event = {
      name: 'projects:switcher_opened',
      properties: { project_count_bucket: '2-5' },
    } as const
    registry.trackProjectsEvent(event)

    expect(a.trackProjectsEvent).toHaveBeenCalledExactlyOnceWith(event)
  })

  it('dispatches a lineage event to every provider that records it', () => {
    const a: TelemetryProvider = { trackLineageEvent: vi.fn() }
    const b: TelemetryProvider = {}
    const registry = new TelemetryRegistry()
    registry.registerProvider(a)
    registry.registerProvider(b)

    const event = {
      name: 'lineage:panel_opened',
      properties: { is_upload: false },
    } as const
    registry.trackLineageEvent(event)

    expect(a.trackLineageEvent).toHaveBeenCalledExactlyOnceWith(event)
  })

  it('dispatches unified auth retry outcomes to supporting providers', () => {
    const trackUnifiedAuthRetry = vi.fn()
    const registry = new TelemetryRegistry()
    registry.registerProvider({ trackUnifiedAuthRetry })
    registry.registerProvider({})

    registry.trackUnifiedAuthRetry({
      transport: 'fetch',
      outcome: 'failed',
      final_status: 401,
      failure_reason: 'retry_rejected',
    })

    expect(trackUnifiedAuthRetry).toHaveBeenCalledExactlyOnceWith({
      transport: 'fetch',
      outcome: 'failed',
      final_status: 401,
      failure_reason: 'retry_rejected',
    })
  })

  it('dispatches trackAddApiCreditButtonClicked with its source', () => {
    const provider: TelemetryProvider = {
      trackAddApiCreditButtonClicked: vi.fn(),
    }
    const registry = new TelemetryRegistry()
    registry.registerProvider(provider)

    registry.trackAddApiCreditButtonClicked({ source: 'credits_panel' })

    expect(
      provider.trackAddApiCreditButtonClicked,
    ).toHaveBeenCalledExactlyOnceWith({ source: 'credits_panel' })
  })

  it('skips providers that do not implement trackSearchQuery', () => {
    const empty: TelemetryProvider = {}
    const registry = new TelemetryRegistry()
    registry.registerProvider(empty)

    expect(() =>
      registry.trackSearchQuery({
        surface: 'settings',
        query: 'theme',
        query_length: 5,
        result_count: 0,
        has_results: false,
      }),
    ).not.toThrow()
  })

  it('dispatches subscription cancellation telemetry to every registered provider', () => {
    const a: TelemetryProvider = { trackSubscriptionCancellation: vi.fn() }
    const b: TelemetryProvider = { trackSubscriptionCancellation: vi.fn() }
    const registry = new TelemetryRegistry()
    registry.registerProvider(a)
    registry.registerProvider(b)

    const payload = {
      source: 'cancel_plan_menu' as const,
      current_tier: 'standard',
      cycle: 'monthly' as const,
      end_date: '2026-08-01T00:00:00.000Z',
    }
    registry.trackSubscriptionCancellation('flow_opened', payload)

    expect(a.trackSubscriptionCancellation).toHaveBeenCalledExactlyOnceWith(
      'flow_opened',
      payload,
    )
    expect(b.trackSubscriptionCancellation).toHaveBeenCalledExactlyOnceWith(
      'flow_opened',
      payload,
    )
  })

  it('dispatches resubscribe click telemetry to every registered provider', () => {
    const a: TelemetryProvider = { trackResubscribeClicked: vi.fn() }
    const b: TelemetryProvider = { trackResubscribeClicked: vi.fn() }
    const registry = new TelemetryRegistry()
    registry.registerProvider(a)
    registry.registerProvider(b)

    const payload = { source: 'settings_billing_panel' as const }
    registry.trackResubscribeClicked(payload)

    expect(a.trackResubscribeClicked).toHaveBeenCalledExactlyOnceWith(payload)
    expect(b.trackResubscribeClicked).toHaveBeenCalledExactlyOnceWith(payload)
  })

  it('dispatches trackWorkspaceInviteFailed to every registered provider', () => {
    const a: TelemetryProvider = { trackWorkspaceInviteFailed: vi.fn() }
    const b: TelemetryProvider = { trackWorkspaceInviteFailed: vi.fn() }
    const registry = new TelemetryRegistry()
    registry.registerProvider(a)
    registry.registerProvider(b)

    const payload = {
      source: 'settings_members' as const,
      attempted_count: 3,
      failed_count: 1,
    }
    registry.trackWorkspaceInviteFailed(payload)

    expect(a.trackWorkspaceInviteFailed).toHaveBeenCalledExactlyOnceWith(
      payload,
    )
    expect(b.trackWorkspaceInviteFailed).toHaveBeenCalledExactlyOnceWith(
      payload,
    )
  })

  it('dispatches the same canonical billing event to every provider', () => {
    const a: TelemetryProvider = { trackBillingEvent: vi.fn() }
    const b: TelemetryProvider = { trackBillingEvent: vi.fn() }
    const registry = new TelemetryRegistry()
    registry.registerProvider(a)
    registry.registerProvider(b)

    const event: BillingTelemetryEvent = {
      operation: 'operation',
      stage: 'failed',
      outcome: 'failure',
      billing_op_id: 'op-1',
      operation_type: 'subscription',
      failure_category: 'provider_decline',
    }
    registry.trackBillingEvent(event)

    expect(a.trackBillingEvent).toHaveBeenCalledExactlyOnceWith(event)
    expect(b.trackBillingEvent).toHaveBeenCalledExactlyOnceWith(event)
  })

  it('dispatches the same checkout journey event to every provider', () => {
    const a: TelemetryProvider = { trackCheckoutJourneyEvent: vi.fn() }
    const b: TelemetryProvider = { trackCheckoutJourneyEvent: vi.fn() }
    const registry = new TelemetryRegistry()
    registry.registerProvider(a)
    registry.registerProvider(b)

    const event: CheckoutJourneyTelemetryEvent = {
      phase: 'entered',
      checkout_journey_id: 'journey-1',
      checkout_entered_at: '2026-09-09T00:00:00.000Z',
      assignment_status: 'resolved',
      assigned_arm: 'treatment',
      entry_flow: 'initial_subscription',
      entry_source: 'pricing',
    }
    registry.trackCheckoutJourneyEvent(event)

    expect(a.trackCheckoutJourneyEvent).toHaveBeenCalledExactlyOnceWith(event)
    expect(b.trackCheckoutJourneyEvent).toHaveBeenCalledExactlyOnceWith(event)
  })

  it('dispatches trackWidgetFavoriteToggled to every registered provider', () => {
    const a: TelemetryProvider = { trackWidgetFavoriteToggled: vi.fn() }
    const b: TelemetryProvider = { trackWidgetFavoriteToggled: vi.fn() }
    const registry = new TelemetryRegistry()
    registry.registerProvider(a)
    registry.registerProvider(b)

    const payload = {
      node_type: 'CheckpointLoaderSimple',
      widget_name: 'ckpt_name',
      widget_type: 'combo',
      is_favorited: true,
      source: 'right_side_panel' as const,
    }
    registry.trackWidgetFavoriteToggled(payload)

    expect(a.trackWidgetFavoriteToggled).toHaveBeenCalledExactlyOnceWith(
      payload,
    )
    expect(b.trackWidgetFavoriteToggled).toHaveBeenCalledExactlyOnceWith(
      payload,
    )
  })

  it('dispatches prompt editor experiment events to every registered provider', () => {
    const providers = [0, 1].map((): TelemetryProvider => ({
      trackPromptEditorExposure: vi.fn(),
      trackPromptEditorOpened: vi.fn(),
      trackPromptEditorClosed: vi.fn(),
    }))
    const registry = new TelemetryRegistry()
    providers.forEach((provider) => registry.registerProvider(provider))
    const exposure = {
      variant: 'panel' as const,
      '$feature/prompt-editor-surface': 'panel' as const,
    }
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

    registry.trackPromptEditorExposure(exposure)
    registry.trackPromptEditorOpened(opened)
    registry.trackPromptEditorClosed(closed)

    expect(
      providers.map((provider) => ({
        exposure: vi.mocked(provider.trackPromptEditorExposure!).mock.calls,
        opened: vi.mocked(provider.trackPromptEditorOpened!).mock.calls,
        closed: vi.mocked(provider.trackPromptEditorClosed!).mock.calls,
      })),
    ).toEqual([
      { exposure: [[exposure]], opened: [[opened]], closed: [[closed]] },
      { exposure: [[exposure]], opened: [[opened]], closed: [[closed]] },
    ])
  })

  describe('agent telemetry dispatch', () => {
    const feedbackMetadata = {
      message_id: 'm1',
      turn_id: 'm1',
      vote: 'up',
      workflow_id: null,
    } satisfies AgentMessageFeedbackMetadata
    const panelOpenedMetadata = {
      source: 'topbar_button',
      auth_state: 'signed_out',
    } satisfies AgentPanelOpenedMetadata
    const panelClosedMetadata = {
      source: 'close_button',
      open_duration_ms: 1200,
    } satisfies AgentPanelClosedMetadata
    const entryClickedMetadata = {
      resulting_state: 'opened',
    } satisfies AgentEntryButtonClickedMetadata
    const messageSentMetadata = {
      attachment_count: 1,
      node_tag_count: 2,
      skill_count: 1,
      thread_id: 'th-1',
      workflow_id: 'w1',
      client_message_id: 'cm-1',
      input_method: 'typed',
      starter_prompt_id: null,
      starter_prompt_click_id: null,
      canvas_stale_cause: null,
      canvas_node_count: null,
      canvas_live_node_count: null,
      canvas_cleared_since_last_send: false,
    } satisfies AgentMessageSentMetadata
    const starterPromptClickedMetadata = {
      prompt_id: 'slot_1',
      prompt_index: 0,
      prompt_count: 5,
      prompt_text_hash: 'deadbeef',
      visible_prompt_count: 5,
      locale: 'en',
      click_id: 'click-1',
      draft_was_empty: true,
    } satisfies AgentStarterPromptClickedMetadata
    const consentShownMetadata = {
      trigger: 'button_click',
    } satisfies AgentConsentShownMetadata
    const consentResolvedMetadata = {
      decision: 'dismissed',
      save_error_shown: true,
    } satisfies AgentConsentResolvedMetadata
    const onboardingStepMetadata = {
      step: 2,
      card: 'workflow',
      total: 3,
      action: 'next',
    } satisfies AgentOnboardingStepMetadata
    const nodeTaggedMetadata = {
      source: 'mention_picker',
      node_count: 1,
    } satisfies AgentNodeTaggedMetadata
    const skillSelectedMetadata = {
      source: 'slash_picker',
      skill_kind: 'built_in',
    } satisfies AgentSkillSelectedMetadata
    const skillSavedMetadata = {
      mode: 'add',
      outcome: 'saved',
    } satisfies AgentSkillSavedMetadata
    const workflowAppliedMetadata = {
      workflow_id: 'w1',
      target: 'active_tab_open',
    } satisfies AgentWorkflowAppliedMetadata
    const paywallShownMetadata = {
      reason: 'subscription_inactive',
      surface: 'credits_exhausted',
    } satisfies AgentPaywallShownMetadata
    const paywallCtaMetadata = {
      cta: 'add_credits',
      surface: 'refused_send',
    } satisfies AgentPaywallCtaMetadata
    const errorMetadata = {
      error_class: 'request_failed',
      failure_stage: 'pre_acceptance',
      retryable: true,
      turn_accepted: false,
      ui_treatment: 'inline_notice',
    } satisfies AgentErrorMetadata
    const freeUseExposureMetadata = {
      placement: 'above-input',
      '$feature/agent-free-use-message-placement': 'above-input',
    } satisfies AgentFreeUseExposureMetadata
    const freeUseNoticeMetadata = {
      action: 'shown',
      placement: 'above-input',
    } satisfies AgentFreeUseNoticeMetadata
    const creditTransitionNoticeMetadata = {
      action: 'shown',
    } satisfies AgentCreditTransitionNoticeMetadata
    const starterPromptPersonalizationMetadata = {
      strategy: 'profile_canvas',
      assignment_source: 'qa-override',
      personalization_applied: true,
      profile_source: 'survey',
      canvas_presence: 'present',
      catalog_version: 'v2.0-en-draft',
      prompt_count: 5,
      locale: 'en'
    } satisfies AgentStarterPromptPersonalizationMetadata
    const creditUsageExposureMetadata = {
      variant: 'treatment',
      '$feature/agent-credit-usage-summary': 'treatment',
    } satisfies AgentCreditUsageExposureMetadata

    const cases = [
      {
        method: 'trackAgentError',
        expected: { ...errorMetadata },
        invoke: (registry) => registry.trackAgentError(errorMetadata),
      },
      {
        method: 'trackAgentFreeUseExposure',
        expected: { ...freeUseExposureMetadata },
        invoke: (registry) =>
          registry.trackAgentFreeUseExposure(freeUseExposureMetadata),
      },
      {
        method: 'trackAgentStarterPromptPersonalization',
        expected: { ...starterPromptPersonalizationMetadata },
        invoke: (registry) =>
          registry.trackAgentStarterPromptPersonalization(
            starterPromptPersonalizationMetadata
          )
      },
      {
        method: 'trackAgentFreeUseNotice',
        expected: { ...freeUseNoticeMetadata },
        invoke: (registry) =>
          registry.trackAgentFreeUseNotice(freeUseNoticeMetadata),
      },
      {
        method: 'trackAgentCreditTransitionNotice',
        expected: { ...creditTransitionNoticeMetadata },
        invoke: (registry) =>
          registry.trackAgentCreditTransitionNotice(
            creditTransitionNoticeMetadata,
          ),
      },
      {
        method: 'trackAgentCreditUsageExposure',
        expected: { ...creditUsageExposureMetadata },
        invoke: (registry) =>
          registry.trackAgentCreditUsageExposure(creditUsageExposureMetadata),
      },
      {
        method: 'trackAgentMessageFeedback',
        expected: { ...feedbackMetadata },
        invoke: (registry) =>
          registry.trackAgentMessageFeedback(feedbackMetadata),
      },
      {
        method: 'trackAgentPanelOpened',
        expected: { ...panelOpenedMetadata },
        invoke: (registry) =>
          registry.trackAgentPanelOpened(panelOpenedMetadata),
      },
      {
        method: 'trackAgentPanelClosed',
        expected: { ...panelClosedMetadata },
        invoke: (registry) =>
          registry.trackAgentPanelClosed(panelClosedMetadata),
      },
      {
        method: 'trackAgentPanelRenderStalled',
        expected: { stage: 'root_unresolved' },
        invoke: (registry) =>
          registry.trackAgentPanelRenderStalled({ stage: 'root_unresolved' }),
      },
      {
        method: 'trackAgentReplyMediaLoadFailed',
        expected: {
          media_kind: 'image',
          url_type: 'api_view',
          resource_kind: 'output',
          environment: 'cloud',
          status: 404,
        },
        invoke: (registry) =>
          registry.trackAgentReplyMediaLoadFailed({
            media_kind: 'image',
            url_type: 'api_view',
            resource_kind: 'output',
            environment: 'cloud',
            status: 404,
          }),
      },
      {
        method: 'trackAgentEntryButtonClicked',
        expected: { ...entryClickedMetadata },
        invoke: (registry) =>
          registry.trackAgentEntryButtonClicked(entryClickedMetadata),
      },
      {
        method: 'trackAgentCloseButtonClicked',
        expected: undefined,
        invoke: (registry) => registry.trackAgentCloseButtonClicked(),
      },
      {
        method: 'trackAgentMessageSent',
        expected: { ...messageSentMetadata },
        invoke: (registry) =>
          registry.trackAgentMessageSent(messageSentMetadata),
      },
      {
        method: 'trackAgentStarterPromptClicked',
        expected: { ...starterPromptClickedMetadata },
        invoke: (registry) =>
          registry.trackAgentStarterPromptClicked(starterPromptClickedMetadata),
      },
      {
        method: 'trackAgentConsentShown',
        expected: { ...consentShownMetadata },
        invoke: (registry) =>
          registry.trackAgentConsentShown(consentShownMetadata),
      },
      {
        method: 'trackAgentConsentResolved',
        expected: { ...consentResolvedMetadata },
        invoke: (registry) =>
          registry.trackAgentConsentResolved(consentResolvedMetadata),
      },
      {
        method: 'trackAgentOnboardingShown',
        expected: undefined,
        invoke: (registry) => registry.trackAgentOnboardingShown(),
      },
      {
        method: 'trackAgentOnboardingStep',
        expected: { ...onboardingStepMetadata },
        invoke: (registry) =>
          registry.trackAgentOnboardingStep(onboardingStepMetadata),
      },
      {
        method: 'trackAgentNodeTagged',
        expected: { ...nodeTaggedMetadata },
        invoke: (registry) => registry.trackAgentNodeTagged(nodeTaggedMetadata),
      },
      {
        method: 'trackAgentSkillSelected',
        expected: { ...skillSelectedMetadata },
        invoke: (registry) =>
          registry.trackAgentSkillSelected(skillSelectedMetadata),
      },
      {
        method: 'trackAgentSkillSaved',
        expected: { ...skillSavedMetadata },
        invoke: (registry) => registry.trackAgentSkillSaved(skillSavedMetadata),
      },
      {
        method: 'trackAgentAttachButtonClicked',
        expected: { method: 'menu' },
        invoke: (registry) =>
          registry.trackAgentAttachButtonClicked({ method: 'menu' }),
      },
      {
        method: 'trackAgentWorkflowApplied',
        expected: { ...workflowAppliedMetadata },
        invoke: (registry) =>
          registry.trackAgentWorkflowApplied(workflowAppliedMetadata),
      },
      {
        method: 'trackAgentGraphProjection',
        expected: {
          op_id: 'op-1',
          op_count: 2,
          sequence: 7,
          stage: 'applied',
          added_count: 0,
          removed_count: 2,
          apply_failure_count: 0,
        },
        invoke: (registry) =>
          registry.trackAgentGraphProjection({
            op_id: 'op-1',
            op_count: 2,
            sequence: 7,
            stage: 'applied',
            added_count: 0,
            removed_count: 2,
            apply_failure_count: 0,
          }),
      },
      {
        method: 'trackAgentStopClicked',
        expected: { method: 'escape', turn_id: 't1', turn_elapsed_ms: 42 },
        invoke: (registry) =>
          registry.trackAgentStopClicked({
            method: 'escape',
            turn_id: 't1',
            turn_elapsed_ms: 42,
          }),
      },
      {
        method: 'trackAgentWorkflowBound',
        expected: {
          thread_id: 'th1',
          workflow_id: 'w1',
          prev_workflow_id: null,
          bind_source: 'minted',
        },
        invoke: (registry) =>
          registry.trackAgentWorkflowBound({
            thread_id: 'th1',
            workflow_id: 'w1',
            prev_workflow_id: null,
            bind_source: 'minted',
          }),
      },
      {
        method: 'trackAgentRunApprovalShown',
        expected: { ask_id: 'a1', turn_id: 't1', workflow_id: 'w1' },
        invoke: (registry) =>
          registry.trackAgentRunApprovalShown({
            ask_id: 'a1',
            turn_id: 't1',
            workflow_id: 'w1',
          }),
      },
      {
        method: 'trackAgentRunCostEstimateShown',
        expected: {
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
        invoke: (registry) =>
          registry.trackAgentRunCostEstimateShown({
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
      },
      {
        method: 'trackAgentRunApprovalResolved',
        expected: {
          ask_id: 'a1',
          turn_id: 't1',
          decision: 'run',
          time_to_decide_ms: 120,
        },
        invoke: (registry) =>
          registry.trackAgentRunApprovalResolved({
            ask_id: 'a1',
            turn_id: 't1',
            decision: 'run',
            time_to_decide_ms: 120,
          }),
      },
      {
        method: 'trackAgentRunApprovalAnswerFailed',
        expected: { ask_id: 'a1', turn_id: 't1' },
        invoke: (registry) =>
          registry.trackAgentRunApprovalAnswerFailed({
            ask_id: 'a1',
            turn_id: 't1',
          }),
      },
      {
        method: 'trackAgentRunApprovalRecoveryAttempted',
        expected: { ask_id: 'a1', turn_id: 't1', cause: 'reconnect' },
        invoke: (registry) =>
          registry.trackAgentRunApprovalRecoveryAttempted({
            ask_id: 'a1',
            turn_id: 't1',
            cause: 'reconnect',
          }),
      },
      {
        method: 'trackAgentRunApprovalRecoveryOutcome',
        expected: {
          ask_id: 'a1',
          turn_id: 't1',
          cause: 'reconnect',
          outcome: 'restored',
        },
        invoke: (registry) =>
          registry.trackAgentRunApprovalRecoveryOutcome({
            ask_id: 'a1',
            turn_id: 't1',
            cause: 'reconnect',
            outcome: 'restored',
          }),
      },
      {
        method: 'trackAgentRunApprovalRecoverySkipped',
        expected: {
          ask_id: 'a1',
          turn_id: 't1',
          cause: 'reconnect',
          reason: 'retired',
        },
        invoke: (registry) =>
          registry.trackAgentRunApprovalRecoverySkipped({
            ask_id: 'a1',
            turn_id: 't1',
            cause: 'reconnect',
            reason: 'retired',
          }),
      },
      {
        method: 'trackAgentRunModeChanged',
        expected: { from: 'ask_approval', to: 'auto' },
        invoke: (registry) =>
          registry.trackAgentRunModeChanged({
            from: 'ask_approval',
            to: 'auto',
          }),
      },
      {
        method: 'trackAgentThreadStarted',
        expected: { source: 'history_select' },
        invoke: (registry) =>
          registry.trackAgentThreadStarted({ source: 'history_select' }),
      },
      {
        method: 'trackAgentConsentNotOffered',
        expected: { reason: 'first_run_screen' },
        invoke: (registry) =>
          registry.trackAgentConsentNotOffered({ reason: 'first_run_screen' }),
      },
      {
        method: 'trackAgentConsentOfferExited',
        expected: {
          exit: 'card_already_seen',
          stage: 'offer',
          retry_armed: false,
        },
        invoke: (registry) =>
          registry.trackAgentConsentOfferExited({
            exit: 'card_already_seen',
            stage: 'offer',
            retry_armed: false,
          }),
      },
      {
        method: 'trackAgentConsentOfferExited',
        expected: {
          exit: 'scope_changed_after_read',
          stage: 'request',
          retry_armed: false,
          trigger: 'button_click',
        },
        invoke: (registry) =>
          registry.trackAgentConsentOfferExited({
            exit: 'scope_changed_after_read',
            stage: 'request',
            retry_armed: false,
            trigger: 'button_click',
          }),
      },
      {
        method: 'trackAgentOnboardingNotShown',
        expected: { reason: 'app_mode' },
        invoke: (registry) =>
          registry.trackAgentOnboardingNotShown({ reason: 'app_mode' }),
      },
      {
        method: 'trackAgentTargetUnavailable',
        expected: {
          cause: 'restore_not_listed',
          workflow_id: 'wf-1',
          startup_tab_restore_settled: false,
        },
        invoke: (registry) =>
          registry.trackAgentTargetUnavailable({
            cause: 'restore_not_listed',
            workflow_id: 'wf-1',
            startup_tab_restore_settled: false,
          }),
      },
      {
        method: 'trackAgentSendGated',
        expected: {
          gate: 'coach',
          outcome: 'held',
          reason: null,
          client_message_id: 'client-message-1',
          held_ms: null,
          thread_id: 'thread-1',
          client_session_id: 'client-session-1',
        },
        invoke: (registry) =>
          registry.trackAgentSendGated({
            gate: 'coach',
            outcome: 'held',
            reason: null,
            client_message_id: 'client-message-1',
            held_ms: null,
            thread_id: 'thread-1',
            client_session_id: 'client-session-1',
          }),
      },
      {
        method: 'trackAgentPaywallShown',
        expected: { ...paywallShownMetadata },
        invoke: (registry) =>
          registry.trackAgentPaywallShown(paywallShownMetadata),
      },
      {
        method: 'trackAgentCompareShown',
        expected: { kind: 'upscale', surface: 'chat' },
        invoke: (registry) =>
          registry.trackAgentCompareShown({ kind: 'upscale', surface: 'chat' }),
      },
      {
        method: 'trackAgentCompareDragged',
        expected: { kind: 'edit', surface: 'chat' },
        invoke: (registry) =>
          registry.trackAgentCompareDragged({ kind: 'edit', surface: 'chat' }),
      },
      {
        method: 'trackAgentCompareInspected',
        expected: { kind: 'edit', surface: 'chat', max_zoom_bucket: '2-4' },
        invoke: (registry) =>
          registry.trackAgentCompareInspected({
            kind: 'edit',
            surface: 'chat',
            max_zoom_bucket: '2-4',
          }),
      },
      {
        method: 'trackAgentPaywallCtaClicked',
        expected: { ...paywallCtaMetadata },
        invoke: (registry) =>
          registry.trackAgentPaywallCtaClicked(paywallCtaMetadata),
      },
    ] satisfies ReadonlyArray<{
      method: AgentDispatchMethod
      expected: unknown
      invoke: (registry: TelemetryRegistry) => void
    }>

    type CoveredDispatchMethod = (typeof cases)[number]['method']

    it('covers every agent dispatch method with a case', () => {
      expectTypeOf<
        Exclude<AgentDispatchMethod, CoveredDispatchMethod>
      >().toBeNever()

      const dispatched = Object.getOwnPropertyNames(TelemetryRegistry.prototype)
        .filter((name) => name.startsWith('trackAgent'))
        .sort()
      const covered = new Set(cases.map((testCase) => testCase.method))

      expect([...covered].sort()).toEqual(dispatched)
    })

    it.for(cases)(
      'dispatches $method with $expected to every registered provider',
      ({ method, expected, invoke }) => {
        const a: TelemetryProvider = { [method]: vi.fn() }
        const b: TelemetryProvider = { [method]: vi.fn() }
        const registry = new TelemetryRegistry()
        registry.registerProvider(a)
        registry.registerProvider(b)

        invoke(registry)

        for (const provider of [a, b]) {
          const spy = provider[method]
          if (expected === undefined) {
            expect(spy).toHaveBeenCalledExactlyOnceWith()
          } else {
            expect(spy).toHaveBeenCalledExactlyOnceWith(expected)
          }
        }
      },
    )
  })

  describe('first-run screen dispatch', () => {
    it('dispatches a first-run screen dismissal to every registered provider', () => {
      const a: TelemetryProvider = { trackFirstRunScreenDismissed: vi.fn() }
      const b: TelemetryProvider = { trackFirstRunScreenDismissed: vi.fn() }
      const registry = new TelemetryRegistry()
      registry.registerProvider(a)
      registry.registerProvider(b)

      registry.trackFirstRunScreenDismissed({
        method: 'start_blank',
        visible_duration_ms: 1200,
      })

      expect(a.trackFirstRunScreenDismissed).toHaveBeenCalledExactlyOnceWith({
        method: 'start_blank',
        visible_duration_ms: 1200,
      })
      expect(b.trackFirstRunScreenDismissed).toHaveBeenCalledExactlyOnceWith({
        method: 'start_blank',
        visible_duration_ms: 1200,
      })
    })
  })
})
