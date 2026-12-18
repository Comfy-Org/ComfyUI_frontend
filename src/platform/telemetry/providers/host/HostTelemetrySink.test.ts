import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { ComfyDesktop2TelemetryBridge } from '@comfyorg/comfyui-desktop-bridge-types'
import { reportError } from '@comfyorg/telemetry/reportError'
import type {
  AgentMessageSentMetadata,
  LocalMcpTelemetryEvent,
  RunOnCloudTelemetryEvent
} from '@comfyorg/telemetry/types'
import { TelemetryEvents } from '@comfyorg/telemetry/types'

import {
  HostTelemetrySink,
  enrollHostProactiveGreeting,
  trackHostProactiveGreetingMessage
} from './HostTelemetrySink'

vi.mock(import('@comfyorg/telemetry/reportError'))
vi.mock(import('@/platform/telemetry/utils/getExecutionContext'), () => ({
  getExecutionContext: () => state.executionContext
}))
vi.mock(import('@/platform/telemetry/utils/getAgentPanelOpen'), () => ({
  getAgentPanelOpen: () => state.agentPanelOpen
}))

const state = vi.hoisted(() => ({
  capture: vi.fn(),
  agentPanelOpen: false,
  executionContext: {
    is_template: true,
    workflow_name: 'flux_inpaint.app',
    is_app: true,
    is_app_mode: true,
    search_id: 'search-host-1',
    search_session_id: 'session-host-1',
    template_source: 'default',
    custom_node_count: 0,
    api_node_count: 0,
    toolkit_node_count: 0,
    subgraph_count: 0,
    total_node_count: 5,
    has_api_nodes: false,
    api_node_names: [] as string[],
    has_toolkit_nodes: false,
    toolkit_node_names: [] as string[]
  }
}))

function withBuild(properties: object = {}) {
  return {
    ...properties,
    frontend_version: __COMFYUI_FRONTEND_VERSION__,
    frontend_commit: __COMFYUI_FRONTEND_COMMIT__
  }
}

describe('HostTelemetrySink', () => {
  beforeEach(() => {
    state.agentPanelOpen = false
    window.__comfyDesktop2 = {
      isRemote: () => false,
      Telemetry: {
        capture: state.capture
      }
    }
  })

  afterEach(() => {
    delete window.__comfyDesktop2
  })

  it.for(['visible', 'queue_status_unknown'] as const)(
    'uses the dedicated Desktop bridge for %s without generic capture',
    (outcome) => {
      const captureRunImageOutput = vi.fn()
      const capture = vi.fn()
      const Telemetry = { capture, captureRunImageOutput }
      window.__comfyDesktop2 = { isRemote: () => false, Telemetry }
      new HostTelemetrySink().trackRunImageOutput({
        phase: 'resolved',
        surface: 'vue_graph',
        output_kind: 'persisted_image',
        execution_mode: 'local',
        started_at_unix_ms: 100,
        duration_ms: 9,
        outcome
      })
      expect(captureRunImageOutput).toHaveBeenCalledExactlyOnceWith(
        'app:workflow_run_image_output_resolved',
        { started_at_unix_ms: 100, duration_ms: 9, outcome }
      )
      expect(capture).not.toHaveBeenCalled()
    }
  )

  it('drops Run vitals on Desktop builds without the dedicated bridge', () => {
    new HostTelemetrySink().trackRunImageOutput({
      phase: 'started',
      surface: 'vue_graph',
      output_kind: 'persisted_image',
      execution_mode: 'local',
      started_at_unix_ms: 100,
      duration_ms: 1
    })
    expect(state.capture).not.toHaveBeenCalled()
  })

  it('forwards run button telemetry to the host bridge', () => {
    new HostTelemetrySink().trackRunButton({
      subscribe_to_run: true,
      workflow_type: 'custom',
      workflow_name: 'Host workflow',
      custom_node_count: 2,
      total_node_count: 4,
      subgraph_count: 1,
      has_api_nodes: true,
      api_node_names: ['LoadImage'],
      has_toolkit_nodes: false,
      toolkit_node_names: [],
      trigger_source: 'button',
      view_mode: 'graph',
      is_app_mode: false,
      dock_state: 'docked',
      agent_panel_open: true
    })

    expect(state.capture).toHaveBeenCalledExactlyOnceWith(
      TelemetryEvents.RUN_BUTTON_CLICKED,
      withBuild({
        subscribe_to_run: true,
        workflow_type: 'custom',
        workflow_name: 'Host workflow',
        custom_node_count: 2,
        total_node_count: 4,
        subgraph_count: 1,
        has_api_nodes: true,
        api_node_names: ['LoadImage'],
        has_toolkit_nodes: false,
        toolkit_node_names: [],
        trigger_source: 'button',
        view_mode: 'graph',
        is_app_mode: false,
        dock_state: 'docked',
        agent_panel_open: true
      })
    )
  })

  it('keeps primitive arrays and drops nested payloads', () => {
    new HostTelemetrySink().trackWorkflowImported({
      missing_node_count: 2,
      missing_node_types: ['MissingA', 'MissingB'],
      missing_node_packs: [
        {
          pack_id: 'pack',
          node_types: ['MissingA']
        }
      ],
      open_source: 'file_drop',
      share_id: 'share-id'
    })

    expect(state.capture).toHaveBeenCalledExactlyOnceWith(
      TelemetryEvents.WORKFLOW_IMPORTED,
      withBuild({
        missing_node_count: 2,
        missing_node_types: ['MissingA', 'MissingB'],
        open_source: 'file_drop',
        share_id: 'share-id'
      })
    )
  })

  it('forwards execution_start, execution_success, shell_layout, template_workflow_opened, and missing-model events with Desktop/Cloud parity', () => {
    const sink = new HostTelemetrySink()
    state.agentPanelOpen = true

    sink.trackTemplate({
      workflow_name: 'flux_inpaint.app',
      template_source: 'default',
      open_source: 'launcher_search',
      search_id: 'search-host-1',
      search_session_id: 'session-host-1'
    })
    sink.trackWorkflowImported({
      missing_node_count: 0,
      missing_node_types: [],
      open_source: 'launcher_search',
      search_id: 'search-host-1',
      search_session_id: 'session-host-1'
    })
    sink.trackShellLayout({
      view_mode: 'app',
      is_app_mode: true,
      dock_state: 'docked',
      actionbar_position: 'Top',
      active_sidebar_tab: null,
      right_side_panel_open: false,
      bottom_panel_open: false,
      open_workflow_tabs: 1
    })
    sink.trackRunButton({
      subscribe_to_run: false,
      workflow_type: 'template',
      workflow_name: 'flux_inpaint.app',
      custom_node_count: 0,
      total_node_count: 5,
      subgraph_count: 0,
      has_api_nodes: false,
      api_node_names: [],
      has_toolkit_nodes: false,
      toolkit_node_names: [],
      trigger_source: 'linear',
      view_mode: 'app',
      is_app_mode: true,
      is_app: true,
      search_id: 'search-host-1',
      search_session_id: 'session-host-1',
      dock_state: 'docked',
      agent_panel_open: true
    })
    sink.trackWorkflowExecution()
    sink.trackExecutionSuccess({
      jobId: 'job-host-1',
      workflow_name: 'flux_inpaint.app',
      is_template: true,
      is_app: true,
      is_app_mode: true,
      search_id: 'search-host-1',
      search_session_id: 'session-host-1'
    })
    sink.trackMissingModelsShown({
      surface: 'error_panel',
      missing_model_count: 1,
      downloadable_count: 1,
      gated_count: 0,
      is_template: true,
      workflow_name: 'flux_inpaint.app',
      search_id: 'search-host-1',
      search_session_id: 'session-host-1'
    })
    sink.trackMissingModelsAction({
      surface: 'error_panel',
      action: 'download_single',
      model_directory: 'checkpoints',
      is_gated: false,
      is_template: true,
      workflow_name: 'flux_inpaint.app',
      search_id: 'search-host-1',
      search_session_id: 'session-host-1'
    })

    expect(state.capture).toHaveBeenCalledWith(
      TelemetryEvents.TEMPLATE_WORKFLOW_OPENED,
      withBuild({
        workflow_name: 'flux_inpaint.app',
        template_source: 'default',
        open_source: 'launcher_search',
        search_id: 'search-host-1',
        search_session_id: 'session-host-1'
      })
    )
    expect(state.capture).toHaveBeenCalledWith(
      TelemetryEvents.SHELL_LAYOUT,
      withBuild({
        view_mode: 'app',
        is_app_mode: true,
        dock_state: 'docked',
        actionbar_position: 'Top',
        active_sidebar_tab: null,
        right_side_panel_open: false,
        bottom_panel_open: false,
        open_workflow_tabs: 1
      })
    )
    expect(state.capture).toHaveBeenCalledWith(
      TelemetryEvents.EXECUTION_START,
      withBuild({
        ...state.executionContext,
        trigger_source: 'linear',
        agent_panel_open: true
      })
    )
    expect(state.capture).toHaveBeenCalledWith(
      TelemetryEvents.EXECUTION_SUCCESS,
      withBuild({
        jobId: 'job-host-1',
        workflow_name: 'flux_inpaint.app',
        is_template: true,
        is_app: true,
        is_app_mode: true,
        search_id: 'search-host-1',
        search_session_id: 'session-host-1'
      })
    )
    expect(state.capture).toHaveBeenCalledWith(
      TelemetryEvents.MISSING_MODELS_SHOWN,
      withBuild({
        surface: 'error_panel',
        missing_model_count: 1,
        downloadable_count: 1,
        gated_count: 0,
        is_template: true,
        workflow_name: 'flux_inpaint.app',
        search_id: 'search-host-1',
        search_session_id: 'session-host-1'
      })
    )
    expect(state.capture).toHaveBeenCalledWith(
      TelemetryEvents.MISSING_MODELS_ACTION_TAKEN,
      withBuild({
        surface: 'error_panel',
        action: 'download_single',
        model_directory: 'checkpoints',
        is_gated: false,
        is_template: true,
        workflow_name: 'flux_inpaint.app',
        search_id: 'search-host-1',
        search_session_id: 'session-host-1'
      })
    )

    // Subsequent trackWorkflowExecution without a preceding trackRunButton resets trigger_source to 'unknown'
    sink.trackWorkflowExecution()
    expect(state.capture).toHaveBeenLastCalledWith(
      TelemetryEvents.EXECUTION_START,
      withBuild({
        ...state.executionContext,
        trigger_source: 'unknown',
        agent_panel_open: true
      })
    )
  })

  it('forwards begin checkout using the existing GA4 event name', () => {
    new HostTelemetrySink().trackBeginCheckout({
      user_id: 'user-id',
      tier: 'pro',
      cycle: 'monthly',
      checkout_type: 'new',
      ecommerce: {
        items: [
          {
            item_name: 'Pro',
            price: 100,
            quantity: 1
          }
        ]
      }
    })

    expect(state.capture).toHaveBeenCalledExactlyOnceWith(
      TelemetryEvents.BEGIN_CHECKOUT,
      withBuild({
        user_id: 'user-id',
        tier: 'pro',
        cycle: 'monthly',
        checkout_type: 'new'
      })
    )
  })

  it('forwards subscription cancellation telemetry to the host bridge', () => {
    new HostTelemetrySink().trackSubscriptionCancellation('confirmed', {
      source: 'cancel_plan_menu',
      current_tier: 'standard',
      cycle: 'yearly',
      end_date: '2026-08-01T00:00:00.000Z'
    })

    expect(state.capture).toHaveBeenCalledExactlyOnceWith(
      TelemetryEvents.SUBSCRIPTION_CANCEL_CONFIRMED,
      withBuild({
        source: 'cancel_plan_menu',
        current_tier: 'standard',
        cycle: 'yearly',
        end_date: '2026-08-01T00:00:00.000Z'
      })
    )
  })

  it('forwards resubscribe click telemetry to the host bridge', () => {
    new HostTelemetrySink().trackResubscribeClicked({
      source: 'pricing_dialog'
    })

    expect(state.capture).toHaveBeenCalledExactlyOnceWith(
      TelemetryEvents.RESUBSCRIBE_BUTTON_CLICKED,
      withBuild({ source: 'pricing_dialog' })
    )
  })

  it('forwards lightbox video load failures to the host bridge', () => {
    new HostTelemetrySink().trackImageLoadFailed({
      source: 'lightbox_video',
      vhs_preview: true,
      probe_outcome: 'probed',
      status: 404
    })

    expect(state.capture).toHaveBeenCalledExactlyOnceWith(
      TelemetryEvents.IMAGE_LOAD_FAILED,
      withBuild({
        source: 'lightbox_video',
        vhs_preview: true,
        probe_outcome: 'probed',
        status: 404
      })
    )
  })

  it('keeps node preview load failures off the host bridge', () => {
    new HostTelemetrySink().trackImageLoadFailed({
      source: 'node_video_preview'
    })

    expect(state.capture).not.toHaveBeenCalled()
  })

  it('forwards add-credit clicks with their source', () => {
    new HostTelemetrySink().trackAddApiCreditButtonClicked({
      source: 'avatar_menu'
    })

    expect(state.capture).toHaveBeenCalledExactlyOnceWith(
      TelemetryEvents.ADD_API_CREDIT_BUTTON_CLICKED,
      withBuild({ source: 'avatar_menu' })
    )
  })

  it('forwards agent paywall impressions with their reason and surface', () => {
    new HostTelemetrySink().trackAgentPaywallShown({
      reason: 'subscription_inactive',
      surface: 'credits_exhausted'
    })

    expect(state.capture).toHaveBeenCalledExactlyOnceWith(
      TelemetryEvents.AGENT_PAYWALL_SHOWN,
      withBuild({
        reason: 'subscription_inactive',
        surface: 'credits_exhausted'
      })
    )
  })

  it('forwards agent paywall CTA clicks with their cta and surface', () => {
    new HostTelemetrySink().trackAgentPaywallCtaClicked({
      cta: 'add_credits',
      surface: 'refused_send'
    })

    expect(state.capture).toHaveBeenCalledExactlyOnceWith(
      TelemetryEvents.AGENT_PAYWALL_CTA_CLICKED,
      withBuild({ cta: 'add_credits', surface: 'refused_send' })
    )
  })

  it('forwards Agent credit transition notice interactions', () => {
    new HostTelemetrySink().trackAgentCreditTransitionNotice({
      action: 'shown'
    })

    expect(state.capture).toHaveBeenCalledExactlyOnceWith(
      TelemetryEvents.AGENT_CREDIT_TRANSITION_NOTICE,
      withBuild({ action: 'shown' })
    )
  })

  it('forwards canonical billing events with their derived name and payload, claiming no surface', () => {
    new HostTelemetrySink().trackBillingEvent({
      operation: 'operation',
      stage: 'succeeded',
      outcome: 'success',
      billing_op_id: 'op-1',
      operation_type: 'subscription',
      tier: 'pro',
      cycle: 'monthly',
      checkout_type: 'new'
    })

    expect(state.capture).toHaveBeenCalledExactlyOnceWith(
      TelemetryEvents.BILLING_OPERATION_SUCCEEDED,
      withBuild({
        operation: 'operation',
        stage: 'succeeded',
        outcome: 'success',
        billing_op_id: 'op-1',
        operation_type: 'subscription',
        tier: 'pro',
        cycle: 'monthly',
        checkout_type: 'new'
      })
    )
  })

  it('forwards billing failures with their failure category', () => {
    new HostTelemetrySink().trackBillingEvent({
      operation: 'topup',
      stage: 'failed',
      outcome: 'failure',
      billing_op_id: 'op-2',
      failure_category: 'provider_decline'
    })

    expect(state.capture).toHaveBeenCalledExactlyOnceWith(
      TelemetryEvents.BILLING_TOPUP_FAILED,
      withBuild({
        operation: 'topup',
        stage: 'failed',
        outcome: 'failure',
        billing_op_id: 'op-2',
        failure_category: 'provider_decline'
      })
    )
  })

  it.for([
    {
      name: TelemetryEvents.AGENT_COMPARE_SHOWN,
      track: (sink: HostTelemetrySink) =>
        sink.trackAgentCompareShown({ kind: 'upscale', surface: 'chat' }),
      properties: { kind: 'upscale', surface: 'chat' }
    },
    {
      name: TelemetryEvents.AGENT_COMPARE_DRAGGED,
      track: (sink: HostTelemetrySink) =>
        sink.trackAgentCompareDragged({ kind: 'edit', surface: 'chat' }),
      properties: { kind: 'edit', surface: 'chat' }
    },
    {
      name: TelemetryEvents.AGENT_COMPARE_INSPECTED,
      track: (sink: HostTelemetrySink) =>
        sink.trackAgentCompareInspected({
          kind: 'edit',
          surface: 'chat',
          max_zoom_bucket: '2-4'
        }),
      properties: { kind: 'edit', surface: 'chat', max_zoom_bucket: '2-4' }
    },
    {
      name: TelemetryEvents.AGENT_MESSAGE_FEEDBACK,
      track: (sink: HostTelemetrySink) =>
        sink.trackAgentMessageFeedback({
          message_id: 'message-1',
          turn_id: 'message-1',
          vote: 'up',
          workflow_id: 'workflow-1'
        }),
      properties: {
        message_id: 'message-1',
        turn_id: 'message-1',
        vote: 'up',
        workflow_id: 'workflow-1'
      }
    },
    {
      name: TelemetryEvents.AGENT_PANEL_OPENED,
      track: (sink: HostTelemetrySink) =>
        sink.trackAgentPanelOpened({ source: 'topbar_button' }),
      properties: { source: 'topbar_button' }
    },
    {
      name: TelemetryEvents.NEW_TAB_SCREEN_SHOWN,
      track: (sink: HostTelemetrySink) =>
        sink.trackNewTabScreenShown({
          has_recents: true,
          is_return: false
        }),
      properties: { has_recents: true, is_return: false }
    },
    {
      name: TelemetryEvents.NEW_TAB_ACTION,
      track: (sink: HostTelemetrySink) =>
        sink.trackNewTabAction({
          action: 'recent',
          position: 1,
          is_open_tab: false,
          has_recents: true
        }),
      properties: {
        action: 'recent',
        position: 1,
        is_open_tab: false,
        has_recents: true
      }
    },
    {
      name: TelemetryEvents.AGENT_PANEL_CLOSED,
      track: (sink: HostTelemetrySink) =>
        sink.trackAgentPanelClosed({
          source: 'close_button',
          open_duration_ms: 1234
        }),
      properties: { source: 'close_button', open_duration_ms: 1234 }
    },
    {
      name: TelemetryEvents.AGENT_PANEL_RENDER_STALLED,
      track: (sink: HostTelemetrySink) =>
        sink.trackAgentPanelRenderStalled({
          stage: 'root_resolved_not_mounted'
        }),
      properties: { stage: 'root_resolved_not_mounted' }
    },
    {
      name: TelemetryEvents.AGENT_REPLY_MEDIA_LOAD_FAILED,
      track: (sink: HostTelemetrySink) =>
        sink.trackAgentReplyMediaLoadFailed({
          media_kind: 'image',
          url_type: 'external',
          environment: 'desktop'
        }),
      properties: {
        media_kind: 'image',
        url_type: 'external',
        environment: 'desktop'
      }
    },
    {
      name: TelemetryEvents.AGENT_ENTRY_BUTTON_CLICKED,
      track: (sink: HostTelemetrySink) =>
        sink.trackAgentEntryButtonClicked({ resulting_state: 'opened' }),
      properties: { resulting_state: 'opened' }
    },
    {
      name: TelemetryEvents.AGENT_CLOSE_BUTTON_CLICKED,
      track: (sink: HostTelemetrySink) => sink.trackAgentCloseButtonClicked(),
      properties: undefined
    },
    {
      name: TelemetryEvents.AGENT_MESSAGE_SENT,
      track: (sink: HostTelemetrySink) =>
        sink.trackAgentMessageSent({
          attachment_count: 2,
          node_tag_count: 1,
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
          canvas_cleared_since_last_send: false
        }),
      properties: {
        attachment_count: 2,
        node_tag_count: 1,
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
        canvas_cleared_since_last_send: false
      }
    },
    {
      name: TelemetryEvents.AGENT_MESSAGE_SENT,
      track: (sink: HostTelemetrySink) =>
        sink.trackAgentMessageSent({
          attachment_count: 0,
          node_tag_count: 0,
          skill_count: 0,
          thread_id: null,
          workflow_id: null,
          client_message_id: 'client-message-2',
          input_method: 'typed',
          starter_prompt_id: null,
          starter_prompt_click_id: null,
          canvas_stale_cause: null,
          canvas_node_count: null,
          canvas_live_node_count: null,
          canvas_cleared_since_last_send: false
        }),
      properties: {
        attachment_count: 0,
        node_tag_count: 0,
        skill_count: 0,
        thread_id: null,
        workflow_id: null,
        client_message_id: 'client-message-2',
        input_method: 'typed',
        starter_prompt_id: null,
        starter_prompt_click_id: null,
        canvas_stale_cause: null,
        canvas_node_count: null,
        canvas_live_node_count: null,
        canvas_cleared_since_last_send: false
      }
    },
    {
      name: TelemetryEvents.AGENT_STARTER_PROMPT_CLICKED,
      track: (sink: HostTelemetrySink) =>
        sink.trackAgentStarterPromptClicked({
          prompt_id: 'slot_4',
          prompt_index: 3,
          prompt_count: 5,
          visible_prompt_count: 3,
          prompt_text_hash: 'deadbeef',
          locale: 'en',
          click_id: 'click-1',
          draft_was_empty: false
        }),
      properties: {
        prompt_id: 'slot_4',
        prompt_index: 3,
        prompt_count: 5,
        visible_prompt_count: 3,
        prompt_text_hash: 'deadbeef',
        locale: 'en',
        click_id: 'click-1',
        draft_was_empty: false
      }
    },
    {
      name: TelemetryEvents.AGENT_FREE_USE_NOTICE,
      track: (sink: HostTelemetrySink) =>
        sink.trackAgentFreeUseNotice({
          action: 'dismissed',
          placement: 'top-banner'
        }),
      properties: { action: 'dismissed', placement: 'top-banner' }
    },
    {
      name: TelemetryEvents.AGENT_FREE_USE_EXPOSURE,
      track: (sink: HostTelemetrySink) =>
        sink.trackAgentFreeUseExposure({
          placement: 'control',
          '$feature/agent-free-use-message-placement': 'control'
        }),
      properties: {
        placement: 'control',
        '$feature/agent-free-use-message-placement': 'control'
      }
    },
    {
      name: TelemetryEvents.AGENT_CREDIT_USAGE_EXPOSURE,
      track: (sink: HostTelemetrySink) =>
        sink.trackAgentCreditUsageExposure({
          variant: 'control',
          '$feature/agent-credit-usage-summary': 'control'
        }),
      properties: {
        variant: 'control',
        '$feature/agent-credit-usage-summary': 'control'
      }
    },
    {
      name: TelemetryEvents.PROMPT_EDITOR_EXPOSURE,
      track: (sink: HostTelemetrySink) =>
        sink.trackPromptEditorExposure({
          variant: 'control',
          '$feature/prompt-editor-surface': 'control'
        }),
      properties: {
        variant: 'control',
        '$feature/prompt-editor-surface': 'control'
      }
    },
    {
      name: TelemetryEvents.PROMPT_EDITOR_OPENED,
      track: (sink: HostTelemetrySink) =>
        sink.trackPromptEditorOpened({
          surface: 'dialog',
          trigger: 'expand_button'
        }),
      properties: { surface: 'dialog', trigger: 'expand_button' }
    },
    {
      name: TelemetryEvents.PROMPT_EDITOR_CLOSED,
      track: (sink: HostTelemetrySink) =>
        sink.trackPromptEditorClosed({
          surface: 'dialog',
          trigger: 'expand_button',
          end_reason: 'close',
          duration_ms: 900,
          input_count: 3,
          node_switch_count: 0
        }),
      properties: {
        surface: 'dialog',
        trigger: 'expand_button',
        end_reason: 'close',
        duration_ms: 900,
        input_count: 3,
        node_switch_count: 0
      }
    },
    {
      name: TelemetryEvents.AGENT_CONSENT_SHOWN,
      track: (sink: HostTelemetrySink) =>
        sink.trackAgentConsentShown({ trigger: 'first_load' }),
      properties: { trigger: 'first_load' }
    },
    {
      name: TelemetryEvents.AGENT_CONSENT_RESOLVED,
      track: (sink: HostTelemetrySink) =>
        sink.trackAgentConsentResolved({
          decision: 'dismissed',
          save_error_shown: true
        }),
      properties: { decision: 'dismissed', save_error_shown: true }
    },
    {
      name: TelemetryEvents.AGENT_ONBOARDING_SHOWN,
      track: (sink: HostTelemetrySink) => sink.trackAgentOnboardingShown(),
      properties: undefined
    },
    {
      name: TelemetryEvents.AGENT_ONBOARDING_STEP,
      track: (sink: HostTelemetrySink) =>
        sink.trackAgentOnboardingStep({
          step: 3,
          card: 'history',
          total: 3,
          action: 'finish'
        }),
      properties: { step: 3, card: 'history', total: 3, action: 'finish' }
    },
    {
      name: TelemetryEvents.AGENT_NODE_TAGGED,
      track: (sink: HostTelemetrySink) =>
        sink.trackAgentNodeTagged({ source: 'plus_menu', node_count: 2 }),
      properties: { source: 'plus_menu', node_count: 2 }
    },
    {
      name: TelemetryEvents.AGENT_SKILL_SELECTED,
      track: (sink: HostTelemetrySink) =>
        sink.trackAgentSkillSelected({
          source: 'add_menu',
          skill_kind: 'user'
        }),
      properties: { source: 'add_menu', skill_kind: 'user' }
    },
    {
      name: TelemetryEvents.AGENT_SKILL_SAVED,
      track: (sink: HostTelemetrySink) =>
        sink.trackAgentSkillSaved({ mode: 'edit', outcome: 'budget_full' }),
      properties: { mode: 'edit', outcome: 'budget_full' }
    },
    {
      name: TelemetryEvents.AGENT_ATTACH_BUTTON_CLICKED,
      track: (sink: HostTelemetrySink) =>
        sink.trackAgentAttachButtonClicked({ method: 'drag_drop' }),
      properties: { method: 'drag_drop' }
    },
    {
      name: TelemetryEvents.AGENT_STOP_CLICKED,
      track: (sink: HostTelemetrySink) =>
        sink.trackAgentStopClicked({
          method: 'button',
          turn_id: 'turn-1',
          turn_elapsed_ms: 250
        }),
      properties: {
        method: 'button',
        turn_id: 'turn-1',
        turn_elapsed_ms: 250
      }
    },
    {
      name: TelemetryEvents.AGENT_ERROR,
      track: (sink: HostTelemetrySink) =>
        sink.trackAgentError({
          error_class: 'workflow_sync_failed',
          failure_stage: 'post_acceptance',
          retryable: false,
          turn_accepted: true,
          ui_treatment: 'toast',
          sync_error_code: 'stale_client_schema'
        }),
      properties: {
        error_class: 'workflow_sync_failed',
        failure_stage: 'post_acceptance',
        retryable: false,
        turn_accepted: true,
        ui_treatment: 'toast',
        sync_error_code: 'stale_client_schema'
      }
    },
    {
      name: TelemetryEvents.AGENT_WORKFLOW_BOUND,
      track: (sink: HostTelemetrySink) =>
        sink.trackAgentWorkflowBound({
          thread_id: 'thread-1',
          workflow_id: 'workflow-2',
          prev_workflow_id: 'workflow-1',
          bind_source: 'active_tab'
        }),
      properties: {
        thread_id: 'thread-1',
        workflow_id: 'workflow-2',
        prev_workflow_id: 'workflow-1',
        bind_source: 'active_tab'
      }
    },
    {
      name: TelemetryEvents.AGENT_RUN_APPROVAL_SHOWN,
      track: (sink: HostTelemetrySink) =>
        sink.trackAgentRunApprovalShown({
          ask_id: 'ask-1',
          turn_id: 'turn-1',
          workflow_id: 'workflow-1'
        }),
      properties: {
        ask_id: 'ask-1',
        turn_id: 'turn-1',
        workflow_id: 'workflow-1'
      }
    },
    {
      name: TelemetryEvents.AGENT_RUN_COST_ESTIMATE_SHOWN,
      track: (sink: HostTelemetrySink) =>
        sink.trackAgentRunCostEstimateShown({
          ask_id: 'a1',
          workflow_id: 'w1',
          min_credits: 19,
          max_credits: 19,
          priced_count: 2,
          per_unit_count: 0,
          unpriced_count: 1,
          coverage: 'partial',
          is_lower_bound: true,
          approximate: false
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
        approximate: false
      }
    },
    {
      name: TelemetryEvents.AGENT_RUN_APPROVAL_RESOLVED,
      track: (sink: HostTelemetrySink) =>
        sink.trackAgentRunApprovalResolved({
          ask_id: 'ask-1',
          turn_id: 'turn-1',
          decision: 'cancel',
          time_to_decide_ms: 300
        }),
      properties: {
        ask_id: 'ask-1',
        turn_id: 'turn-1',
        decision: 'cancel',
        time_to_decide_ms: 300
      }
    },
    {
      name: TelemetryEvents.AGENT_RUN_APPROVAL_ANSWER_FAILED,
      track: (sink: HostTelemetrySink) =>
        sink.trackAgentRunApprovalAnswerFailed({
          ask_id: 'ask-1',
          turn_id: 'turn-1'
        }),
      properties: { ask_id: 'ask-1', turn_id: 'turn-1' }
    },
    {
      name: TelemetryEvents.AGENT_RUN_APPROVAL_RECOVERY_ATTEMPTED,
      track: (sink: HostTelemetrySink) =>
        sink.trackAgentRunApprovalRecoveryAttempted({
          ask_id: 'ask-1',
          turn_id: 'turn-1',
          cause: 'hydrate'
        }),
      properties: { ask_id: 'ask-1', turn_id: 'turn-1', cause: 'hydrate' }
    },
    {
      name: TelemetryEvents.AGENT_RUN_APPROVAL_RECOVERY_OUTCOME,
      track: (sink: HostTelemetrySink) =>
        sink.trackAgentRunApprovalRecoveryOutcome({
          ask_id: 'ask-1',
          turn_id: 'turn-1',
          cause: 'hydrate',
          outcome: 'not_found'
        }),
      properties: {
        ask_id: 'ask-1',
        turn_id: 'turn-1',
        cause: 'hydrate',
        outcome: 'not_found'
      }
    },
    {
      name: TelemetryEvents.AGENT_RUN_MODE_CHANGED,
      track: (sink: HostTelemetrySink) =>
        sink.trackAgentRunModeChanged({ from: 'ask_approval', to: 'auto' }),
      properties: { from: 'ask_approval', to: 'auto' }
    },
    {
      name: TelemetryEvents.AGENT_THREAD_STARTED,
      track: (sink: HostTelemetrySink) =>
        sink.trackAgentThreadStarted({ source: 'new_chat_button' }),
      properties: { source: 'new_chat_button' }
    },
    {
      name: TelemetryEvents.AGENT_WORKFLOW_APPLIED,
      track: (sink: HostTelemetrySink) =>
        sink.trackAgentWorkflowApplied({
          workflow_id: 'workflow-1',
          target: 'active_tab_switch'
        }),
      properties: {
        workflow_id: 'workflow-1',
        target: 'active_tab_switch'
      }
    },
    {
      name: TelemetryEvents.AGENT_CONSENT_NOT_OFFERED,
      track: (sink: HostTelemetrySink) =>
        sink.trackAgentConsentNotOffered({ reason: 'tour_active' }),
      properties: { reason: 'tour_active' }
    },
    {
      name: TelemetryEvents.FIRST_RUN_SCREEN_DISMISSED,
      track: (sink: HostTelemetrySink) =>
        sink.trackFirstRunScreenDismissed({
          method: 'escape',
          visible_duration_ms: null
        }),
      properties: { method: 'escape', visible_duration_ms: null }
    },
    {
      name: TelemetryEvents.AGENT_CONSENT_OFFER_EXITED,
      track: (sink: HostTelemetrySink) =>
        sink.trackAgentConsentOfferExited({
          exit: 'consent_unresolved',
          stage: 'offer',
          retry_armed: true
        }),
      properties: {
        exit: 'consent_unresolved',
        stage: 'offer',
        retry_armed: true
      }
    },
    {
      name: TelemetryEvents.AGENT_CONSENT_OFFER_EXITED,
      track: (sink: HostTelemetrySink) =>
        sink.trackAgentConsentOfferExited({
          exit: 'scope_probe_failed',
          stage: 'request',
          retry_armed: false,
          trigger: 'first_load'
        }),
      properties: {
        exit: 'scope_probe_failed',
        stage: 'request',
        retry_armed: false,
        trigger: 'first_load'
      }
    },
    {
      name: TelemetryEvents.AGENT_ONBOARDING_NOT_SHOWN,
      track: (sink: HostTelemetrySink) =>
        sink.trackAgentOnboardingNotShown({
          reason: 'target_missing',
          step: 2
        }),
      properties: { reason: 'target_missing', step: 2 }
    },
    {
      name: TelemetryEvents.AGENT_TARGET_UNAVAILABLE,
      track: (sink: HostTelemetrySink) =>
        sink.trackAgentTargetUnavailable({
          cause: 'restore_not_listed',
          workflow_id: 'wf-1',
          startup_tab_restore_settled: false
        }),
      properties: {
        cause: 'restore_not_listed',
        workflow_id: 'wf-1',
        startup_tab_restore_settled: false
      }
    },
    {
      name: TelemetryEvents.AGENT_SEND_GATED,
      track: (sink: HostTelemetrySink) =>
        sink.trackAgentSendGated({
          gate: 'consent',
          outcome: 'dropped',
          reason: 'dismissed',
          client_message_id: 'client-message-1',
          held_ms: 1200,
          thread_id: null,
          client_session_id: 'client-session-1'
        }),
      properties: {
        gate: 'consent',
        outcome: 'dropped',
        reason: 'dismissed',
        client_message_id: 'client-message-1',
        held_ms: 1200,
        thread_id: null,
        client_session_id: 'client-session-1'
      }
    }
  ])(
    'forwards $name with properties $properties to the host bridge',
    ({ name, track, properties }) => {
      track(new HostTelemetrySink())

      expect(state.capture).toHaveBeenCalledExactlyOnceWith(
        name,
        withBuild(properties)
      )
    }
  )

  it('forwards link dedup drops to the host bridge', () => {
    new HostTelemetrySink().trackLinkDedupDrop({
      droppedLinkId: 7,
      survivorLinkId: 3,
      target: '12:0'
    })

    expect(state.capture).toHaveBeenCalledExactlyOnceWith(
      TelemetryEvents.LINK_DEDUP_DROP,
      withBuild({
        droppedLinkId: 7,
        survivorLinkId: 3,
        target: '12:0'
      })
    )
  })

  it('forwards a skipped auto top-up notice and its fix to the host bridge', () => {
    const sink = new HostTelemetrySink()
    sink.trackAutoTopUpSkipShown({ reason: 'billing_address_missing' })
    sink.trackAutoTopUpSkipRecoveryClicked({
      reason: 'billing_address_missing',
      action: 'update_billing_address'
    })

    expect(state.capture.mock.calls).toEqual([
      [
        TelemetryEvents.AUTO_TOP_UP_SKIP_SHOWN,
        withBuild({ reason: 'billing_address_missing' })
      ],
      [
        TelemetryEvents.AUTO_TOP_UP_SKIP_RECOVERY_CLICKED,
        withBuild({
          reason: 'billing_address_missing',
          action: 'update_billing_address'
        })
      ]
    ])
  })

  it('forwards payment recovery clicks to the host bridge', () => {
    new HostTelemetrySink().trackPaymentRecoveryClicked({
      surface: 'status_banner',
      workspace_id: 'ws-paused',
      action: 'update_payment'
    })

    expect(state.capture).toHaveBeenCalledExactlyOnceWith(
      TelemetryEvents.PAYMENT_RECOVERY_CLICKED,
      withBuild({
        surface: 'status_banner',
        workspace_id: 'ws-paused',
        action: 'update_payment'
      })
    )
  })

  it('forwards payment recovery impressions to the host bridge', () => {
    new HostTelemetrySink().trackPaymentRecoveryShown({
      surface: 'credit_banner',
      workspace_id: 'ws-paused',
      can_manage_billing: false,
      renewal_invoice_available: true
    })

    expect(state.capture).toHaveBeenCalledExactlyOnceWith(
      TelemetryEvents.PAYMENT_RECOVERY_SHOWN,
      withBuild({
        surface: 'credit_banner',
        workspace_id: 'ws-paused',
        can_manage_billing: false,
        renewal_invoice_available: true
      })
    )
  })

  it('forwards version update surface impressions to the host bridge', () => {
    new HostTelemetrySink().trackVersionUpdateSurfaceShown({
      surface: 'release_toast',
      release_version: '1.2.0',
      current_version: '1.1.0',
      attention: 'medium'
    })

    expect(state.capture).toHaveBeenCalledExactlyOnceWith(
      TelemetryEvents.VERSION_UPDATE_SURFACE_SHOWN,
      withBuild({
        surface: 'release_toast',
        release_version: '1.2.0',
        current_version: '1.1.0',
        attention: 'medium'
      })
    )
  })

  it('forwards version update surface resolutions to the host bridge', () => {
    new HostTelemetrySink().trackVersionUpdateSurfaceResolved({
      surface: 'release_toast',
      release_version: '1.2.0',
      action: 'skipped'
    })

    expect(state.capture).toHaveBeenCalledExactlyOnceWith(
      TelemetryEvents.VERSION_UPDATE_SURFACE_RESOLVED,
      withBuild({
        surface: 'release_toast',
        release_version: '1.2.0',
        action: 'skipped'
      })
    )
  })

  it.for<RunOnCloudTelemetryEvent>([
    {
      name: 'app:run_on_cloud_dialog_shown',
      properties: {
        state: 'ready',
        source: 'cloud_button',
        asks_to_sign_in: true,
        unchecked_input_count: 0
      }
    },
    {
      name: 'app:run_on_cloud_check_failed',
      properties: {
        reason: 'unreadable_model_loader',
        node_type: 'ImpactCheckpointLoader'
      }
    },
    {
      name: 'app:run_on_cloud_save_first_blocked',
      properties: { action: 'open_in_codex', reason: 'modified' }
    }
  ])('forwards the Run on Cloud event $name to the host bridge', (event) => {
    new HostTelemetrySink().trackRunOnCloudEvent(event)

    expect(state.capture).toHaveBeenCalledExactlyOnceWith(
      event.name,
      withBuild(event.properties)
    )
  })

  it.for<LocalMcpTelemetryEvent>([
    { name: 'app:local_mcp_exposed', properties: {} },
    { name: 'app:local_mcp_opened', properties: {} },
    {
      name: 'app:local_mcp_path_selected',
      properties: { client: 'cursor', action: 'copy_config' }
    },
    {
      name: 'app:local_mcp_connected',
      properties: {
        usage_source: 'comfy-cli/comfy-mcp',
        panel_opened_this_session: true
      }
    }
  ])('forwards the Comfy MCP event $name to the host bridge', (event) => {
    new HostTelemetrySink().trackLocalMcpEvent(event)

    expect(state.capture).toHaveBeenCalledExactlyOnceWith(
      event.name,
      withBuild(event.properties)
    )
  })

  it('forwards Projects events with their name and properties to the host bridge', () => {
    new HostTelemetrySink().trackProjectsEvent({
      name: 'projects:switcher_opened',
      properties: { project_count_bucket: '2-5' }
    })

    expect(state.capture).toHaveBeenCalledExactlyOnceWith(
      'projects:switcher_opened',
      withBuild({ project_count_bucket: '2-5' })
    )
  })

  it('overwrites caller-supplied build properties with the running build', () => {
    const properties = {
      action: 'open_in_codex',
      reason: 'modified',
      frontend_version: '0.0.0-spoofed',
      frontend_commit: 'spoofed'
    } as const
    new HostTelemetrySink().trackRunOnCloudEvent({
      name: 'app:run_on_cloud_save_first_blocked',
      properties
    })

    expect(state.capture).toHaveBeenCalledExactlyOnceWith(
      'app:run_on_cloud_save_first_blocked',
      withBuild({ action: 'open_in_codex', reason: 'modified' })
    )
  })

  it('does nothing when the host bridge is absent', () => {
    delete window.__comfyDesktop2

    expect(() =>
      new HostTelemetrySink().trackNodeSearch({ query: 'k sampler' })
    ).not.toThrow()
    expect(state.capture).not.toHaveBeenCalled()
  })
})

describe('proactive greeting host delivery', () => {
  afterEach(() => {
    delete window.__comfyDesktop2
  })

  it('uses acknowledged enrollment and sends flat pair attribution to Desktop', async () => {
    const capture = vi.fn()
    const enrollProactiveGreeting = vi.fn().mockResolvedValue(true)
    window.__comfyDesktop2 = {
      isRemote: () => false,
      Telemetry: Object.assign(
        { capture },
        {
          proactiveGreetingExperimentVersion: 2,
          getProactiveGreetingAdmission: async () => 'allowed',
          enrollProactiveGreeting,
          onProactiveGreetingAdmissionChanged: () => () => undefined
        }
      )
    }
    const context = {
      user_id: 'user-a',
      workspace_id: 'workspace-a',
      group_key: '["user-a","workspace-a"]',
      variant: 'control' as const
    }
    const enrollment = {
      ...context,
      canvas_state: 'empty' as const,
      copy_locale: 'zh'
    }
    expect(await enrollHostProactiveGreeting(enrollment)).toBe(true)
    expect(enrollProactiveGreeting).toHaveBeenCalledExactlyOnceWith({
      proactive_greeting_user_id: 'user-a',
      proactive_greeting_workspace_id: 'workspace-a',
      proactive_greeting_group_key: '["user-a","workspace-a"]',
      proactive_greeting_variant: 'control',
      canvas_state: 'empty',
      copy_locale: 'zh'
    })
    const sent = trackHostProactiveGreetingMessage({
      attachment_count: 0,
      node_tag_count: 0,
      thread_id: null,
      workflow_id: null,
      client_message_id: 'message-a',
      input_method: 'typed',
      starter_prompt_id: null,
      starter_prompt_click_id: null,
      skill_count: 0,
      canvas_stale_cause: null,
      canvas_node_count: null,
      canvas_live_node_count: null,
      canvas_cleared_since_last_send: false,
      proactive_greeting: context
    })
    expect(sent).toBe(true)
    expect(capture.mock.calls).toEqual([
      [
        'app:agent_message_sent',
        withBuild({
          attachment_count: 0,
          node_tag_count: 0,
          thread_id: null,
          workflow_id: null,
          client_message_id: 'message-a',
          input_method: 'typed',
          starter_prompt_id: null,
          starter_prompt_click_id: null,
          skill_count: 0,
          canvas_stale_cause: null,
          canvas_node_count: null,
          canvas_live_node_count: null,
          canvas_cleared_since_last_send: false,
          proactive_greeting_user_id: 'user-a',
          proactive_greeting_workspace_id: 'workspace-a',
          proactive_greeting_group_key: '["user-a","workspace-a"]',
          proactive_greeting_variant: 'control'
        })
      ]
    ])
  })

  it('keeps ordinary sends but strips retained experiment context on a v1 host', async () => {
    const capture = vi.fn()
    window.__comfyDesktop2 = {
      isRemote: () => false,
      Telemetry: Object.assign(
        { capture },
        {
          proactiveGreetingExperimentVersion: 1,
          canEnrollProactiveGreeting: async () => true
        }
      )
    }
    const provider = new HostTelemetrySink()
    const context = {
      user_id: 'user-a',
      workspace_id: 'workspace-a',
      group_key: '["user-a","workspace-a"]',
      variant: 'generic' as const
    }
    const pendingSend: AgentMessageSentMetadata = {
      attachment_count: 0,
      node_tag_count: 0,
      thread_id: null,
      workflow_id: null,
      client_message_id: 'message-a',
      input_method: 'typed',
      starter_prompt_id: null,
      starter_prompt_click_id: null,
      skill_count: 0,
      canvas_stale_cause: null,
      canvas_node_count: null,
      canvas_live_node_count: null,
      canvas_cleared_since_last_send: false,
      proactive_greeting: context
    }
    provider.trackAgentMessageSent(pendingSend)
    expect(
      await provider.trackProactiveGreetingEnrolled({
        ...context,
        canvas_state: 'empty'
      })
    ).toBe(false)
    expect(capture).toHaveBeenCalledExactlyOnceWith(
      'app:agent_message_sent',
      withBuild({
        attachment_count: 0,
        node_tag_count: 0,
        thread_id: null,
        workflow_id: null,
        client_message_id: 'message-a',
        input_method: 'typed',
        starter_prompt_id: null,
        starter_prompt_click_id: null,
        skill_count: 0,
        canvas_stale_cause: null,
        canvas_node_count: null,
        canvas_live_node_count: null,
        canvas_cleared_since_last_send: false
      })
    )
  })

  const context = {
    user_id: 'user-a',
    workspace_id: 'workspace-a',
    group_key: '["user-a","workspace-a"]',
    variant: 'generic' as const
  }

  function installProactiveGreetingBridge(
    capture: ComfyDesktop2TelemetryBridge['capture'],
    enrollProactiveGreeting: () => Promise<unknown>
  ): void {
    window.__comfyDesktop2 = {
      Telemetry: Object.assign(
        { capture },
        {
          proactiveGreetingExperimentVersion: 2,
          getProactiveGreetingAdmission: async () => 'allowed',
          enrollProactiveGreeting,
          onProactiveGreetingAdmissionChanged: () => () => undefined
        }
      )
    }
  }

  it('does not warn when an aborted enrollment request later rejects', async () => {
    let rejectEnrollment!: (error: Error) => void
    const enroll = vi.fn(
      () =>
        new Promise<boolean>((_resolve, reject) => {
          rejectEnrollment = reject
        })
    )
    installProactiveGreetingBridge(vi.fn(), enroll)
    const controller = new AbortController()
    const enrollment = enrollHostProactiveGreeting(
      { ...context, canvas_state: 'empty' },
      controller.signal
    )

    controller.abort()
    rejectEnrollment(new Error('closed panel'))

    await expect(enrollment).resolves.toBe(false)
    expect(reportError).not.toHaveBeenCalled()
  })

  it.for([
    {
      behavior: 'denial',
      enroll: async () => false,
      warnings: []
    },
    {
      behavior: 'malformed acknowledgment',
      enroll: async () => 'true',
      warnings: []
    },
    {
      behavior: 'rejected IPC call',
      enroll: async () => {
        throw new Error('IPC unavailable for user-a, workspace-a')
      },
      warnings: [
        [
          new Error('Desktop proactive greeting bridge call failed'),
          {
            errorType: 'failure_in_desktop_proactive_greeting_bridge',
            surface: 'agent',
            level: 'warning',
            tags: { operation: 'enroll' }
          }
        ]
      ]
    }
  ])('rejects enrollment after $behavior', async ({ enroll, warnings }) => {
    const capture = vi.fn()
    installProactiveGreetingBridge(capture, enroll)
    const enrollment = { ...context, canvas_state: 'workflow' as const }
    const sink = new HostTelemetrySink()

    expect(await sink.trackProactiveGreetingEnrolled(enrollment)).toBe(false)
    expect(await sink.trackProactiveGreetingEnrolled(enrollment)).toBe(false)
    expect(capture).not.toHaveBeenCalled()
    expect(vi.mocked(reportError).mock.calls).toEqual(warnings)
  })

  it('warns once and hands the attributed send back to page telemetry when capture throws', () => {
    const capture = vi.fn(() => {
      throw new Error('IPC unavailable for user-a, workspace-a')
    })
    installProactiveGreetingBridge(capture, async () => true)
    const message: AgentMessageSentMetadata = {
      attachment_count: 0,
      node_tag_count: 0,
      thread_id: null,
      workflow_id: null,
      client_message_id: 'message-a',
      input_method: 'typed',
      starter_prompt_id: null,
      starter_prompt_click_id: null,
      skill_count: 0,
      canvas_stale_cause: null,
      canvas_node_count: null,
      canvas_live_node_count: null,
      canvas_cleared_since_last_send: false,
      proactive_greeting: context
    }

    expect(trackHostProactiveGreetingMessage(message)).toBe(false)
    expect(() =>
      new HostTelemetrySink().trackAgentMessageSent(message)
    ).toThrow('IPC unavailable')
    expect(capture).toHaveBeenCalledTimes(3)
    expect(reportError).toHaveBeenCalledExactlyOnceWith(
      new Error('Desktop proactive greeting bridge call failed'),
      {
        errorType: 'failure_in_desktop_proactive_greeting_bridge',
        surface: 'agent',
        level: 'warning',
        tags: { operation: 'capture' }
      }
    )
  })
})
