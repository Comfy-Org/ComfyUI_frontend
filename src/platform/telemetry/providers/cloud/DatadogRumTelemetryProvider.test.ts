import type {
  BillingTelemetryEvent,
  CheckoutJourneyTelemetryEvent,
} from '@comfyorg/account-core/billing'
import type { SsoTelemetryEvent } from '@comfyorg/account-core/telemetry'
import { TelemetryRegistry } from '@comfyorg/telemetry/TelemetryRegistry'
import { TelemetryEvents } from '@comfyorg/telemetry/types'
import { DEFAULT_LIGHT_THEME_PRESET } from '@comfyorg/theme-core/builtInThemePresets'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { computed } from 'vue'

import { useCurrentUser } from '@/platform/auth/composables/useCurrentUser'
import { useThemeStore } from '@/platform/theme/themeStore'

import { DatadogRumTelemetryProvider } from './DatadogRumTelemetryProvider'

const {
  addAction,
  addDurationVital,
  addFeatureFlagEvaluation,
  getInternalContext,
  setUser,
  clearUser,
} = vi.hoisted(() => ({
  addAction: vi.fn(),
  addDurationVital: vi.fn(),
  addFeatureFlagEvaluation: vi.fn(),
  getInternalContext: vi.fn(),
  setUser: vi.fn(),
  clearUser: vi.fn(),
}))

vi.mock<unknown>(import('@datadog/browser-rum'), () => ({
  datadogRum: {
    addAction,
    addDurationVital,
    addFeatureFlagEvaluation,
    getInternalContext,
    setUser,
    clearUser,
  },
}))

vi.mock(import('@/platform/auth/composables/useCurrentUser'))

beforeEach(() => {
  useCurrentUser().resolvedUserInfo = computed(() => ({
    id: 'restored-user',
  }))
  useCurrentUser().userEmail = computed(() => 'restored@example.com')
})

const assetDownload = {
  phase: 'body',
  auth_credential: 'bearer',
  route: 'assets_content',
  media_kind: 'image',
  surface: 'gallery',
  duration_ms: 120,
  page_age_ms: 5000,
  online: true,
} as const

const workflowExecutionIntent = {
  trigger_source: 'keybinding',
} as const

it('emits a schema refusal as one RUM action', () => {
  addAction.mockClear()
  new DatadogRumTelemetryProvider().trackCmpSchemaMismatch()
  expect(addAction).toHaveBeenCalledTimes(1)
})

it('reports only bounded CMP fields through the registry', () => {
  const registry = new TelemetryRegistry()
  registry.registerProvider(new DatadogRumTelemetryProvider())
  registry.trackCmpSchemaMismatch()
  expect(addAction).toHaveBeenCalledWith('app:cmp_schema_refused', {
    type: 'schema_mismatch',
    source: 'read',
    code: 'unreadable_schema',
    tier: 'frontend',
  })
})

describe('DatadogRumTelemetryProvider', () => {
  it('uses Datadog-compatible names and keeps attribution and timing on both Run vitals', () => {
    const provider = new DatadogRumTelemetryProvider()
    const context = {
      workspace_target: 'workspace_web',
      product_version: '0.1.24',
      surface: 'vue_graph',
      output_kind: 'persisted_image',
      execution_mode: 'cloud',
    } as const
    const started_at_unix_ms = performance.timeOrigin + performance.now()
    provider.trackRunImageOutput({
      ...context,
      started_at_unix_ms,
      phase: 'started',
      duration_ms: 1,
    })
    provider.trackRunImageOutput({
      ...context,
      started_at_unix_ms,
      phase: 'resolved',
      duration_ms: 123,
      outcome: 'visible',
    })
    expect(addDurationVital).toHaveBeenNthCalledWith(
      1,
      'app_workflow_run_image_output_started',
      { startTime: started_at_unix_ms, duration: 1, context },
    )
    expect(addDurationVital).toHaveBeenNthCalledWith(
      2,
      'app_workflow_run_image_output_resolved',
      {
        startTime: started_at_unix_ms,
        duration: 123,
        context: { ...context, outcome: 'visible' },
      },
    )
  })

  it('leaves Run vitals to the Desktop preload when present', () => {
    vi.stubGlobal('__comfyDesktop2', { Telemetry: { capture: vi.fn() } })
    try {
      new DatadogRumTelemetryProvider().trackRunImageOutput({
        phase: 'started',
        surface: 'vue_graph',
        output_kind: 'persisted_image',
        execution_mode: 'cloud',
        started_at_unix_ms: 100,
        duration_ms: 1,
      })
      expect(addDurationVital).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('sends a RUM action when a page session starts on the template catalog', () => {
    new DatadogRumTelemetryProvider().trackCatalogTemplatesSessionStarted()

    expect(addAction).toHaveBeenCalledExactlyOnceWith(
      'app:catalog_templates_session_started',
    )
  })

  it('sends a RUM action when the session returns to the template catalog', () => {
    new DatadogRumTelemetryProvider().trackCatalogTemplatesRecovered()

    expect(addAction).toHaveBeenCalledExactlyOnceWith(
      'app:catalog_templates_recovered',
    )
  })

  it.for([
    { paletteId: 'dark', expectedScheme: 'dark' },
    { paletteId: 'light', expectedScheme: 'light' },
    { paletteId: 'nord', expectedScheme: 'dark' },
  ])(
    'reports the active $paletteId theme after startup',
    ({ paletteId, expectedScheme }) => {
      useThemeStore().activePresetId = paletteId
      const registry = new TelemetryRegistry()
      registry.registerProvider(new DatadogRumTelemetryProvider())

      registry.trackBootstrapComplete({
        outcome: 'completed',
        total_ms: 123,
        phase_count: 0,
        untraced_ms: 123,
        hidden_ms: 0,
        visible_ms: 123,
        phases: {},
      })

      expect(addAction).toHaveBeenCalledExactlyOnceWith('app:theme_loaded', {
        theme: paletteId,
        color_scheme: expectedScheme,
      })
    },
  )

  it('reports custom themes without sending their user-defined IDs', () => {
    useThemeStore().addCustomPreset({
      ...DEFAULT_LIGHT_THEME_PRESET,
      id: 'private-palette-name',
    })

    new DatadogRumTelemetryProvider().trackBootstrapComplete({
      outcome: 'completed',
      total_ms: 123,
      phase_count: 0,
      untraced_ms: 123,
      hidden_ms: 0,
      visible_ms: 123,
      phases: {},
    })

    expect(addAction).toHaveBeenCalledExactlyOnceWith('app:theme_loaded', {
      theme: 'custom',
      color_scheme: 'light',
    })
  })

  it.for(['failed', 'timed_out'] as const)(
    'does not report a loaded theme for %s startup',
    (outcome) => {
      new DatadogRumTelemetryProvider().trackBootstrapComplete({
        outcome,
        total_ms: 123,
        phase_count: 0,
        untraced_ms: 123,
        hidden_ms: 0,
        visible_ms: 123,
        phases: {},
      })

      expect(addAction).not.toHaveBeenCalled()
    },
  )

  it('identifies restored sessions and replaces identity on account changes', () => {
    const provider = new DatadogRumTelemetryProvider()
    provider.trackUserLoggedIn()
    provider.trackAuth({ user_id: 'new-user', email: 'new@example.com' })
    provider.trackAuth({ user_id: 'user-without-email' })

    expect(setUser).toHaveBeenNthCalledWith(1, {
      id: 'restored-user',
      email: 'restored@example.com',
    })
    expect(setUser).toHaveBeenNthCalledWith(2, {
      id: 'new-user',
      email: 'new@example.com',
    })
    expect(setUser).toHaveBeenNthCalledWith(3, { id: 'user-without-email' })
    expect(useCurrentUser().onUserLogout).toHaveBeenCalledOnce()
    vi.mocked(useCurrentUser().onUserLogout).mock.calls[0][0]()
    expect(clearUser).toHaveBeenCalledOnce()
  })

  it('does not identify an unresolved user or send email without an account ID', () => {
    useCurrentUser().resolvedUserInfo = computed(() => null)
    useCurrentUser().userEmail = computed(() => null)
    const provider = new DatadogRumTelemetryProvider()
    provider.trackUserLoggedIn()
    provider.trackAuth({ email: 'unresolved@example.com' })

    expect(setUser).not.toHaveBeenCalled()
    expect(useCurrentUser().onUserLogout).not.toHaveBeenCalled()
  })
  it.for(['subscription_checkout', 'topup'] as const)(
    'emits %s phase and terminal events as RUM actions',
    (operation) => {
      const provider = new DatadogRumTelemetryProvider()
      const events: BillingTelemetryEvent[] = [
        { operation, stage: 'intent', outcome: 'pending' },
        { operation, stage: 'request_sent', outcome: 'pending' },
        operation === 'topup'
          ? {
              operation,
              stage: 'checkout_received',
              outcome: 'pending',
              billing_op_id: 'op-1',
              checkout_status: 'pending',
            }
          : {
              operation,
              stage: 'checkout_received',
              outcome: 'pending',
              billing_op_id: 'op-1',
              checkout_status: 'pending_payment',
            },
        {
          operation,
          stage: 'succeeded',
          outcome: 'success',
          billing_op_id: 'op-1',
        },
        {
          operation,
          stage: 'failed',
          outcome: 'failure',
          billing_op_id: 'op-2',
          failure_category: 'provider_decline',
        },
      ]
      for (const event of events) provider.trackBillingEvent(event)
      expect(addAction.mock.calls).toEqual(
        events.map((event) => [
          `billing.${event.operation}.${event.stage}`,
          { ...event, billing_surface: 'cloud_app' },
        ]),
      )
    },
  )

  it('stamps the cloud app surface on checkout journey actions', () => {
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

    new DatadogRumTelemetryProvider().trackCheckoutJourneyEvent(event)

    expect(addAction).toHaveBeenCalledWith('billing.checkout.entered', {
      ...event,
      schema_version: 1,
      billing_surface: 'cloud_app',
    })
  })

  it('records why the agent chat called its workflow unavailable as a RUM action', () => {
    const metadata = {
      cause: 'restore_not_listed',
      workflow_id: 'wf-1',
      startup_tab_restore_settled: false,
    } as const

    new DatadogRumTelemetryProvider().trackAgentTargetUnavailable(metadata)

    expect(addAction).toHaveBeenCalledExactlyOnceWith(
      TelemetryEvents.AGENT_TARGET_UNAVAILABLE,
      metadata,
    )
  })

  it('records gated agent sends as RUM actions so drop-offs can be monitored', () => {
    const metadata = {
      gate: 'coach',
      outcome: 'dropped',
      reason: 'panel_closed',
      client_message_id: 'client-message-1',
      held_ms: 800,
      thread_id: 'thread-1',
      client_session_id: 'client-session-1',
    } as const

    new DatadogRumTelemetryProvider().trackAgentSendGated(metadata)

    expect(addAction).toHaveBeenCalledExactlyOnceWith(
      TelemetryEvents.AGENT_SEND_GATED,
      metadata,
    )
  })

  it('records status retries as RUM actions', () => {
    const metadata = {
      transport: 'axios',
      method: 'GET',
      host: 'cloud.comfy.org',
      route: '/api/billing/balance',
      attempts: 3,
      final_status: 503,
      outcome: 'exhausted',
    } as const

    new DatadogRumTelemetryProvider().trackFetchStatusRetry(metadata)

    expect(addAction).toHaveBeenCalledExactlyOnceWith(
      TelemetryEvents.FETCH_STATUS_RETRY,
      metadata,
    )
  })

  it('records job frames no workflow can place as RUM actions', () => {
    new DatadogRumTelemetryProvider().trackUnroutableJobFrame({
      predates_load: false,
    })

    expect(addAction).toHaveBeenCalledExactlyOnceWith(
      TelemetryEvents.JOB_FRAME_UNROUTED,
      { predates_load: false },
    )
  })

  it('records fetch timeouts as RUM actions', () => {
    new DatadogRumTelemetryProvider().trackFetchTimeout({
      route: '/userdata/:resource',
      method: 'GET',
      timeout_ms: 60_000,
    })

    expect(addAction).toHaveBeenCalledExactlyOnceWith(
      TelemetryEvents.FETCH_TIMEOUT,
      {
        route: '/userdata/:resource',
        method: 'GET',
        timeout_ms: 60_000,
      },
    )
  })

  it('records terminal unified auth retry outcomes without request data', () => {
    new DatadogRumTelemetryProvider().trackUnifiedAuthRetry({
      transport: 'axios',
      outcome: 'failed',
      final_status: 401,
      failure_reason: 'retry_rejected',
    })

    expect(addAction).toHaveBeenCalledExactlyOnceWith(
      TelemetryEvents.UNIFIED_AUTH_RETRY_FAILED,
      {
        transport: 'axios',
        outcome: 'failed',
        final_status: 401,
        failure_reason: 'retry_rejected',
      },
    )
  })

  it('records proactive unified refresh lifecycle outcomes', () => {
    new DatadogRumTelemetryProvider().trackUnifiedAuthRefresh({
      outcome: 'retries_exhausted',
      retry_count: 3,
    })

    expect(addAction).toHaveBeenCalledExactlyOnceWith(
      TelemetryEvents.UNIFIED_AUTH_REFRESH_FAILED,
      { outcome: 'retries_exhausted', retry_count: 3 },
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
  ] as const)('records the web session event $name as is', (event) => {
    new DatadogRumTelemetryProvider().trackWebSessionEvent(event)

    expect(addAction).toHaveBeenCalledExactlyOnceWith(
      event.name,
      event.properties,
    )
  })

  it.for<SsoTelemetryEvent>([
    {
      name: 'app:sso_required_shown',
      properties: {
        surface: 'cloud_login',
        trigger: 'firebase_sign_in',
        presentation: 'notice',
        flow_id: 'flow-1',
      },
    },
    {
      name: 'app:sso_sign_in_failed',
      properties: {
        surface: 'cloud_app',
        reason: 'state_mismatch',
        flow_id: 'flow-1',
      },
    },
  ])('records the SSO event $name as a custom action', (event) => {
    new DatadogRumTelemetryProvider().trackSsoEvent(event)

    expect(addAction).toHaveBeenCalledExactlyOnceWith(
      event.name,
      event.properties,
    )
  })

  it('records reply media load failures as a custom action', () => {
    const metadata = {
      media_kind: 'video',
      url_type: 'api_view',
      resource_kind: 'temp',
      environment: 'cloud',
      status: 404,
    } as const
    new DatadogRumTelemetryProvider().trackAgentReplyMediaLoadFailed(metadata)

    expect(addAction).toHaveBeenCalledExactlyOnceWith(
      TelemetryEvents.AGENT_REPLY_MEDIA_LOAD_FAILED,
      metadata,
    )
  })

  it('records image load failures by source', () => {
    new DatadogRumTelemetryProvider().trackImageLoadFailed({
      source: 'node_image_preview',
    })

    expect(addAction).toHaveBeenCalledExactlyOnceWith(
      TelemetryEvents.IMAGE_LOAD_FAILED,
      { source: 'node_image_preview' },
    )
  })

  it.for([
    ['completed', TelemetryEvents.ASSET_DOWNLOAD_COMPLETED],
    ['failed', TelemetryEvents.ASSET_DOWNLOAD_FAILED],
  ] as const)(
    'adds a %s asset download as its own RUM action',
    ([outcome, actionName]) => {
      const metadata = { ...assetDownload, outcome }

      new DatadogRumTelemetryProvider().trackAssetDownload(metadata)

      expect(addAction).toHaveBeenCalledExactlyOnceWith(actionName, metadata)
    },
  )

  it.for([
    ['extension.manager:supports-v4', 'extension_manager_supports_v4'],
    ['rollout(beta)[staff]', 'rollout_beta__staff_'],
    [
      'a+b=c&&d||e>f<g!h{i}^j"k“l”~m*n?o\\p',
      'a_b_c__d__e_f_g_h_i__j_k_l__m_n_o_p',
    ],
  ])('normalizes feature flag key %s', ([key, normalizedKey]) => {
    new DatadogRumTelemetryProvider().trackFeatureFlagEvaluation(key, true)

    expect(addFeatureFlagEvaluation).toHaveBeenCalledExactlyOnceWith(
      normalizedKey,
      true,
    )
  })

  it('records the same canonical billing name and context as PostHog', () => {
    const event: BillingTelemetryEvent = {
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
      duration_ms: 4200,
    }

    new DatadogRumTelemetryProvider().trackBillingEvent(event)

    expect(addAction).toHaveBeenCalledExactlyOnceWith(
      TelemetryEvents.BILLING_OPERATION_FAILED,
      { ...event, billing_surface: 'cloud_app' },
    )
  })

  it('drops fields outside the billing telemetry contract', () => {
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

    new DatadogRumTelemetryProvider().trackBillingEvent(event)

    expect(addAction).toHaveBeenCalledExactlyOnceWith(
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

  it('records one successful workflow vital with every stage', () => {
    getInternalContext.mockReturnValue({ view: { id: 'view-a' } })

    new DatadogRumTelemetryProvider().trackExecutionOutcome({
      startTime: 42,
      submissionAcceptedAt: 62,
      executionStartedAt: 92,
      endTime: 142,
      success: true,
      failureReason: '',
      ...workflowExecutionIntent,
      workflowContext: {
        workflow_type: 'custom',
        view_mode: 'graph',
        execution_scope: 'full',
        total_node_count: 42,
        executable_node_count: 12,
        custom_node_count: 3,
        api_node_count: 1,
        subgraph_count: 2,
      },
    })

    expect(getInternalContext).toHaveBeenCalledWith(42)
    expect(addDurationVital).toHaveBeenCalledWith('workflow_execution', {
      startTime: performance.timeOrigin + 42,
      duration: 100,
      context: {
        api_node_count: 1,
        custom_node_count: 3,
        executable_node_count: 12,
        execution_duration_ms: 50,
        execution_scope: 'full',
        execution_started_at_unix_ms: performance.timeOrigin + 92,
        failure_reason: '',
        origin_view_id: 'view-a',
        queue_wait_duration_ms: 30,
        submission_accepted_at_unix_ms: performance.timeOrigin + 62,
        submission_duration_ms: 20,
        subgraph_count: 2,
        success: true,
        terminal_stage: 'execution',
        total_node_count: 42,
        trigger_source: 'keybinding',
        view_mode: 'graph',
        workflow_ended_at_unix_ms: performance.timeOrigin + 142,
        workflow_started_at_unix_ms: performance.timeOrigin + 42,
        workflow_type: 'custom',
      },
    })
  })

  it.for([
    {
      name: 'submission',
      metadata: {
        startTime: 42,
        endTime: 62,
        success: false,
        failureReason: 'submission_rejected',
        ...workflowExecutionIntent,
      },
      duration: 20,
      context: () => ({
        success: false,
        failure_reason: 'submission_rejected',
        terminal_stage: 'submission',
        workflow_started_at_unix_ms: performance.timeOrigin + 42,
        workflow_ended_at_unix_ms: performance.timeOrigin + 62,
        submission_duration_ms: 20,
        trigger_source: 'keybinding',
      }),
    },
    {
      name: 'queue wait',
      metadata: {
        startTime: 42,
        submissionAcceptedAt: 62,
        endTime: 82,
        success: false,
        failureReason: 'execution_failed',
        ...workflowExecutionIntent,
      },
      duration: 40,
      context: () => ({
        success: false,
        failure_reason: 'execution_failed',
        terminal_stage: 'queue_wait',
        workflow_started_at_unix_ms: performance.timeOrigin + 42,
        submission_accepted_at_unix_ms: performance.timeOrigin + 62,
        workflow_ended_at_unix_ms: performance.timeOrigin + 82,
        submission_duration_ms: 20,
        queue_wait_duration_ms: 20,
        trigger_source: 'keybinding',
      }),
    },
    {
      name: 'execution',
      metadata: {
        startTime: 42,
        submissionAcceptedAt: 62,
        executionStartedAt: 92,
        endTime: 142,
        success: false,
        failureReason: 'execution_failed',
        ...workflowExecutionIntent,
      },
      duration: 100,
      context: () => ({
        success: false,
        failure_reason: 'execution_failed',
        terminal_stage: 'execution',
        workflow_started_at_unix_ms: performance.timeOrigin + 42,
        submission_accepted_at_unix_ms: performance.timeOrigin + 62,
        execution_started_at_unix_ms: performance.timeOrigin + 92,
        workflow_ended_at_unix_ms: performance.timeOrigin + 142,
        submission_duration_ms: 20,
        queue_wait_duration_ms: 30,
        execution_duration_ms: 50,
        trigger_source: 'keybinding',
      }),
    },
  ] as const)(
    'records a failed workflow vital ending during $name',
    ({ metadata, duration, context }) => {
      getInternalContext.mockReturnValue(undefined)

      new DatadogRumTelemetryProvider().trackExecutionOutcome(metadata)

      expect(addDurationVital).toHaveBeenCalledWith('workflow_execution', {
        startTime: performance.timeOrigin + 42,
        duration,
        context: context(),
      })
    },
  )

  it('keeps stage timestamps monotonic when execution finishes before the submission response', () => {
    getInternalContext.mockReturnValue(undefined)

    new DatadogRumTelemetryProvider().trackExecutionOutcome({
      startTime: 42,
      executionStartedAt: 52,
      submissionAcceptedAt: 62,
      endTime: 58,
      success: false,
      failureReason: 'execution_failed',
      ...workflowExecutionIntent,
    })

    expect(addDurationVital).toHaveBeenCalledWith('workflow_execution', {
      startTime: performance.timeOrigin + 42,
      duration: 20,
      context: {
        success: false,
        failure_reason: 'execution_failed',
        terminal_stage: 'execution',
        trigger_source: 'keybinding',
        workflow_started_at_unix_ms: performance.timeOrigin + 42,
        submission_accepted_at_unix_ms: performance.timeOrigin + 62,
        execution_started_at_unix_ms: performance.timeOrigin + 62,
        workflow_ended_at_unix_ms: performance.timeOrigin + 62,
        submission_duration_ms: 20,
        queue_wait_duration_ms: 0,
        execution_duration_ms: 0,
      },
    })
  })
})
