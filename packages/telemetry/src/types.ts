/**
 * Telemetry Provider Interface
 *
 * CRITICAL: OSS Build Safety
 * This module is excluded from OSS builds via conditional compilation.
 * When DISTRIBUTION is unset (OSS builds), Vite's tree-shaking removes this code entirely,
 * ensuring the open source build contains no telemetry dependencies.
 *
 * To verify OSS builds are clean:
 * 1. `DISTRIBUTION= pnpm build` (OSS build)
 * 2. `grep -RinE --include='*.js' 'trackWorkflow|trackEvent|mixpanel' dist/` (should find nothing)
 * 3. Check dist/assets/*.js files contain no tracking code
 */

import type {
  BillingCycle,
  BillingTelemetryEvent,
  BillingTelemetryEventName,
  CheckoutJourneyTelemetryEvent,
  CheckoutJourneyTelemetryEventName,
  CheckoutJourneyTelemetryEventPayload,
  ResubscribeSource,
  BillingTierKey as TierKey,
  SubscriptionCheckoutTier,
  SubscriptionCheckoutType,
} from '@comfyorg/account-core/billing'
import { BILLING_TELEMETRY_EVENTS } from '@comfyorg/account-core/billing'
import type { SessionRefreshOutcome } from '@comfyorg/account-core/session'
import {
  AUTH_TELEMETRY_EVENT,
  SESSION_TELEMETRY_EVENT,
  SSO_TELEMETRY_EVENT,
} from '@comfyorg/account-core/telemetry'
import type {
  AuthErrorMetadata,
  AuthFlowAction,
  AuthMethod,
  SsoTelemetryEvent,
  WebSessionTelemetryEvent,
} from '@comfyorg/account-core/telemetry'
import type { BillingSource } from '@comfyorg/billing-contract'
import type { AppMode } from '@comfyorg/graph-model/appMode'
import type {
  AgentRunMode,
  SubscriptionTier,
  WorkspaceWithRole,
} from '@comfyorg/ingest-types'

export type { AuthMethod }

export type PaymentIntentSource = BillingSource

/**
 * Authentication metadata for sign-up tracking
 */
export interface AuthMetadata {
  method?: AuthMethod
  is_new_user?: boolean
  user_id?: string
  email?: string
  share_id?: string
  referrer_url?: string
  utm_source?: string
  utm_medium?: string
  utm_campaign?: string
}

export type { AuthErrorMetadata, AuthFlowAction }

export type UnifiedAuthRetryFailureReason =
  | 'missing_bearer'
  | 'non_replayable_body'
  | 'remint_failed'
  | 'retry_rejected'
  | 'retry_request_failed'
  | 'token_unavailable'

export interface UnifiedAuthRetryMetadata {
  transport: 'axios' | 'fetch' | 'ws'
  outcome: 'succeeded' | 'failed'
  final_status?: number
  failure_reason?: UnifiedAuthRetryFailureReason
}

export type UnifiedAuthRefreshOutcome = SessionRefreshOutcome

/**
 * Outcome of one proactive unified Cloud-JWT refresh attempt. This lifecycle
 * drives session-cookie rotation, so a dead refresh chain breaks every
 * cookie-authenticated <img>/media load (FE-1595).
 */
export interface UnifiedAuthRefreshMetadata {
  outcome: UnifiedAuthRefreshOutcome
  retry_count?: number
}

/**
 * One attempt to lift a workflow out of an attached image, so the Agent can read
 * the graph instead of only seeing the picture.
 *
 * Counts and reason codes only: never the workflow, the graph, or the file name.
 * `no_workflow` dominates by design, because most attached images are ordinary
 * pictures, so read the other outcomes against it rather than against the total.
 */
export interface EmbeddedWorkflowLiftMetadata {
  outcome:
    | 'lifted'
    | 'unsupported_type'
    | 'oversized_metadata'
    | 'unreadable_metadata'
    | 'parser_error'
    | 'no_workflow'
    | 'prompt_only'
    | 'too_large'
    | 'parse_error'
    | 'not_editor_workflow'
    | 'serialize_error'
  source_type: 'png' | 'webp' | 'avif' | 'other'
  /** Serialized workflow size, present only for `lifted` and `too_large`. */
  workflow_bytes?: number
}

export interface AgentReplyMediaLoadFailureMetadata {
  media_kind: 'image' | 'video' | 'audio'
  url_type: 'api_view' | 'external' | 'other'
  resource_kind?: 'output' | 'temp' | 'input'
  environment: 'cloud' | 'desktop' | 'local'
  status?: number
}

/**
 * One failed image preview. An `<img>` error event reports no status, so
 * everything past `source` is reconstructed by `describeImageLoadFailure()`:
 * `status` comes from re-requesting the URL once, the rest from the URL and the
 * page. Fields are optional because a probe that was capped, blocked or never
 * applicable must still produce a report — a missing field is a real outcome,
 * recorded in `probe_outcome` rather than guessed at.
 */
export interface ImageLoadFailureMetadata {
  /**
   * Which surface failed. `node_image_preview` / `node_video_preview` are the
   * Vue node renderer; `canvas_node_image` / `canvas_node_video` are the
   * litegraph canvas previews. `Comfy.VueNodes.Enabled` defaults off, but on
   * for Cloud and Desktop users whose `Comfy.InstalledVersion` is 1.41.0 or
   * later, and App Builder turns it on.
   * Splitting on this is what keeps a rate measured on one renderer from being
   * read as the rate for everyone.
   * Under Vue nodes, an upload widget still loads its preview through the
   * canvas loader, so one broken upload can report under both a `canvas_*`
   * and a `node_*` source. Count per source rather than summing them.
   * `lightbox_video` is the centered video player opened from the queue,
   * the assets panel or an Agent panel reply.
   */
  source:
    | 'node_image_preview'
    | 'node_video_preview'
    | 'canvas_node_image'
    | 'canvas_node_video'
    | 'lightbox_video'
  /** Load attempts made before giving up, including the first. */
  attempts?: number
  /** True when the load timed out rather than erroring — a stall, not a rejection. */
  timed_out?: boolean
  /** `MediaError.code` of the failed load. Code 4 alone does not prove a format failure; see `status`. */
  media_error_code?: number
  /**
   * Lightbox only. `true`: the VideoHelperSuite advanced preview
   * (`/api/viewvideo`) failed and the lightbox retries the plain URL.
   * `false`: the plain URL failed, so the player had nothing left to try.
   * Count `false` reports for dead players; each report stands alone and does
   * not depend on arrival order or on a later report. That count misses one
   * case: a `true` report with no plain URL to retry leaves the player dead.
   */
  vhs_preview?: boolean
  /** HTTP status of the follow-up probe. Absent unless `probe_outcome` is `probed`. */
  status?: number
  probe_outcome?:
    | 'probed'
    | 'probe_failed'
    | 'probe_timeout'
    | 'probe_capped'
    | 'probe_blocked'
    | 'probe_redirected'
    | 'probe_abandoned'
    | 'invalid_src'
  /** `/api/view?type=` — separates an expired output from a missing upload. */
  resource_kind?: 'output' | 'input' | 'temp' | 'unspecified' | 'not_api_view'
  /** Filename shape only; never the filename, which is user-authored. */
  filename_kind?: 'content_hash' | 'template' | 'named' | 'none'
  /** Time since this page loaded. Auth-expiry failures skew old; 404s do not. */
  page_age_ms?: number
  online?: boolean
  same_origin?: boolean
}

/**
 * One settled cloud file download. Never carries the URL or filename, which
 * are user-authored; `media_kind` is derived from the extension only.
 */
export interface AssetDownloadMetadata {
  outcome: 'completed' | 'failed'
  failure_kind?:
    | 'http'
    | 'network'
    | 'timeout'
    | 'abort'
    | 'body_read'
    | 'unknown'
  /** HTTP status of a non-OK response. Absent when no response arrived. */
  status?: number
  phase: 'headers' | 'body'
  /** `unreported` when the request failed before attaching a credential. */
  auth_credential:
    | 'session-cookie'
    | 'bearer'
    | 'api-key'
    | 'none'
    | 'unreported'
  route: 'assets_content' | 'view' | 'other'
  media_kind: 'image' | 'video' | 'audio' | '3d' | 'text' | 'other'
  surface: string
  size_bytes?: number
  duration_ms: number
  page_age_ms: number
  online: boolean
}

/**
 * One row per session describing how long startup took and where the time
 * went. `total_ms` is measured from navigation start, so it is directly
 * comparable to what a user experiences and can be percentiled across sessions
 * without joining per-phase events.
 *
 * `outcome` keeps the bad sessions in the data:
 * - `completed` — the loading screen came down normally.
 * - `failed` — startup threw; the loading screen came down anyway.
 * - `timed_out` — startup was still running at the watchdog deadline. Emitted
 *   *in addition to* whichever terminal row eventually follows, so a load that
 *   hangs is counted even when it never finishes. `pending` names the phases
 *   still open, which is where the session is stuck.
 *
 * Without the `timed_out` row the sessions users complain about are precisely
 * the ones absent from the data.
 */
export interface BootstrapCompleteMetadata {
  custom_load_mode?: 'deadline' | 'parallel'
  custom_script_count_bucket?: '0' | '1-5' | '6-20' | '21+'
  total_ms: number
  outcome: 'completed' | 'failed' | 'timed_out'
  phase_count: number
  /** Wall-clock ms not covered by any recorded phase. */
  untraced_ms: number
  /** Wall-clock ms the tab was hidden during startup. */
  hidden_ms: number
  /** Wall-clock ms the tab was visible during startup: `total_ms - hidden_ms`. */
  visible_ms: number
  /**
   * Per-phase durations, keyed `<namespace>/<phase>` (e.g.
   * `bootstrap/object-info`). Nested phases intentionally overlap their
   * aggregate parent, so consumers must not sum entries across the map.
   */
  phases: Record<string, number>
  /** Phases still running when this row was emitted. Only set for `timed_out`. */
  pending?: string[]
  /**
   * Failed startup's rejecting phase when its error matches (or none is supplied),
   * else the newest open phase or `untraced`.
   */
  failure_phase?: string
  /**
   * Failed startup's safe error name, or a non-Error rejection's type.
   * May describe an error outside every phase.
   */
  failure_error?: string
}

/**
 * Survey field ids mapped to answers. Fields are backend-overridable, so all
 * are optional.
 */
export interface SurveyResponses {
  // Current default schema (see defaultSurveySchema.ts)
  intent?: string | string[]
  intentOther?: string
  experience?: string
  focus?: string
  source?: string
  sourceOther?: string
  source_social?: string
  // Legacy fields — only emitted by older backend-supplied schemas, never by
  // the current default. Kept so historical responses still typecheck.
  familiarity?: string
  industry?: string
  useCase?: string
  making?: string[]
  role?: string
  teamSize?: string
  usage?: string
}

/** Stages inside the coachmark sequence, which is what `step_count` counts. */
export type OnboardingTourStepStage =
  | 'not_started'
  | 'started'
  | 'step_shown'
  | 'completed'
  | 'skipped'

/** The nudge follows the tour, so it has no step to report. */
export type OnboardingTourNudgeStage =
  | 'nudge_shown'
  | 'explore_templates_clicked'

export type OnboardingTourStage =
  | OnboardingTourStepStage
  | OnboardingTourNudgeStage

export type OnboardingTourSkipReason =
  | 'user'
  | 'target_timeout'
  | 'trigger_lost'
  | 'postponed'

export type OnboardingTourNotStartedReason =
  | 'already_seen'
  | 'no_roles'
  | 'run_only'
  | 'no_steps'
  | 'resolver_failed'

/**
 * `step_number` is 1-based and matches the "Step N of M" indicator the user
 * sees, with `step_count` as M. Both `step_number` and `coach_id` are absent
 * for steps with no numbered spotlight (e.g. the landing). `skip_reason` is
 * present only on the `skipped` stage.
 */
export interface OnboardingTourStepMetadata {
  tour: string
  step_count: number
  step_number?: number
  coach_id?: string
  skip_reason?: OnboardingTourSkipReason
  not_started_reason?: OnboardingTourNotStartedReason
}

/** The nudge is post-tour, so it reports no step and no count. */
export interface OnboardingTourNudgeMetadata {
  tour: string
  /**
   * Whether the tour was walked to the end. Without it `nudge_shown` and
   * `explore_templates_clicked` cannot be split by how the tour ended, so a
   * conversion from a completed tour and one from a tour that never started
   * land in the same bucket.
   */
  tour_completed?: boolean
}

export type OnboardingTourMetadata =
  | OnboardingTourStepMetadata
  | OnboardingTourNudgeMetadata

export type InAppSurveyStage = 'shown' | 'sent' | 'dismissed'

export interface InAppSurveyEvent {
  surveyId: string
  responses?: Record<string, string>
  properties?: Record<string, string>
}

export interface SurveyResponsesNormalized extends SurveyResponses {
  industry_normalized?: string
  industry_raw?: string
  useCase_normalized?: string
  useCase_raw?: string
}

type AuthRail = 'web_session' | 'token'

/**
 * The selected workspace and the auth rail its requests ride on. The RUM
 * global context and the Run-gate events carry it, so a blocked run or a
 * failure can be split by the workspace it was scoped to.
 */
export interface WorkspaceTelemetryContext {
  workspace_id: string
  workspace_type: WorkspaceWithRole['type']
  workspace_role: WorkspaceWithRole['role']
  workspace_tier: SubscriptionTier | null
  auth_rail: AuthRail
}

/** A billing read for the selected workspace that the server resolved for another. */
export interface WorkspaceScopeMismatchMetadata extends WorkspaceTelemetryContext {
  resolved_workspace_id: string
  resolved_workspace_type: WorkspaceWithRole['type'] | 'unknown'
}

/**
 * Run button tracking properties
 */
export interface RunButtonProperties extends Partial<WorkspaceTelemetryContext> {
  subscribe_to_run: boolean
  workflow_type: 'template' | 'custom'
  workflow_name: string
  custom_node_count: number
  total_node_count: number
  subgraph_count: number
  has_api_nodes: boolean
  api_node_names: string[]
  has_toolkit_nodes: boolean
  toolkit_node_names: string[]
  trigger_source?: ExecutionTriggerSource
  view_mode: AppMode
  is_app_mode: boolean
  is_app?: boolean
  search_id?: string
  search_session_id?: string
  dock_state: ActionbarDockState
  /** Whether the agent panel was open when the run was submitted. */
  agent_panel_open: boolean
}

/**
 * Execution context for workflow tracking
 */
export interface ExecutionContext {
  is_template: boolean
  workflow_name?: string
  is_app?: boolean
  is_app_mode?: boolean
  search_id?: string
  search_session_id?: string
  // Template metadata (only present when is_template = true)
  template_source?: string
  template_category?: string
  template_tags?: string[]
  template_models?: string[]
  template_use_case?: string
  template_license?: string
  // Node composition metrics
  custom_node_count: number
  api_node_count: number
  subgraph_count: number
  total_node_count: number
  has_api_nodes: boolean
  api_node_names: string[]
  has_toolkit_nodes: boolean
  toolkit_node_names: string[]
  toolkit_node_count: number
  trigger_source?: ExecutionTriggerSource
}

export interface QueuedExecutionSnapshot {
  workflow_name?: string
  is_template: boolean
  is_app: boolean
  is_app_mode: boolean
  search_id?: string
  search_session_id?: string
}

/**
 * Execution error metadata
 */
export interface ExecutionErrorMetadata extends Partial<QueuedExecutionSnapshot> {
  jobId: string
  nodeId?: string
  nodeType?: string
  error?: string
  /** Python exception class from the execution_error message. */
  exceptionType?: string
  /** Error catalog id the runtime matcher resolves; 'execution_failed' when no rule matches. */
  catalogId?: string
}

export interface WorkflowExecutionContext {
  workflow_type: 'template' | 'custom'
  view_mode: AppMode
  execution_scope: 'full' | 'partial'
  total_node_count: number
  executable_node_count: number
  custom_node_count: number
  api_node_count: number
  subgraph_count: number
}

export interface WorkflowQueueIntent {
  trigger_source?: ExecutionTriggerSource
}

export interface WorkflowExecutionIntent {
  trigger_source: ExecutionTriggerSource
}

export type WorkflowExecutionFailureReason =
  | 'prompt_build_failed'
  | 'submission_rejected'
  | 'submission_failed'
  | 'execution_failed'
  | 'execution_interrupted'

export type RunImageOutputOutcome =
  | 'visible'
  | 'freshness_unknown'
  | 'cache_only'
  | 'submission_failed'
  | 'execution_failed'
  | 'cancelled'
  | 'queue_status_unknown'
  | 'timed_out'

export type RunImageOutputMetadata = {
  workspace_target?: 'workspace_web'
  product_version?: string
  surface: 'vue_graph'
  output_kind: 'persisted_image'
  execution_mode: 'cloud' | 'local'
  started_at_unix_ms: number
  duration_ms: number
} & (
  | { phase: 'started' }
  | { phase: 'resolved'; outcome: RunImageOutputOutcome }
)

interface ExecutionOutcomeBaseMetadata extends WorkflowExecutionIntent {
  startTime: number
  submissionAcceptedAt?: number
  executionStartedAt?: number
  endTime: number
  workflowContext?: WorkflowExecutionContext
}

export type ExecutionOutcomeMetadata = ExecutionOutcomeBaseMetadata &
  (
    | {
        success: true
        failureReason: ''
      }
    | {
        success: false
        failureReason: WorkflowExecutionFailureReason
      }
  )

/**
 * Execution success metadata
 */
export interface ExecutionSuccessMetadata extends Partial<QueuedExecutionSnapshot> {
  jobId: string
}

export interface SharedWorkflowRunMetadata {
  job_id: string
  share_id: string
  view_mode: AppMode
  is_app_mode: boolean
}

export type ActionbarDockState = 'docked' | 'floating'

/**
 * Template metadata for workflow tracking
 */
export interface TemplateMetadata {
  workflow_name: string
  template_source?: string
  template_category?: string
  template_tags?: string[]
  template_models?: string[]
  template_use_case?: string
  template_license?: string
  template_catalog_source?: string
  template_catalog_version?: string
  open_source?: WorkflowOpenSource
  search_id?: string
  search_session_id?: string
}

/**
 * Credit topup metadata
 */
export interface CreditTopupMetadata {
  credit_amount: number
}

/**
 * Workflow import metadata
 */
export interface MissingNodePack {
  /**
   * Custom node pack identifier (cnrId / aux_id from node properties).
   * `'unknown'` when the workflow JSON has no pack hint for the node.
   */
  pack_id: string
  node_types: string[]
}

export interface WorkflowImportMetadata {
  missing_node_count: number
  missing_node_types: string[]
  /**
   * Missing nodes grouped by their custom node pack. Populated from the
   * `cnr_id` / `aux_id` baked into node properties — no network lookups.
   */
  missing_node_packs?: MissingNodePack[]
  /**
   * The source of the workflow open/import action
   */
  open_source?:
    | 'file_button'
    | 'file_drop'
    | 'template'
    | 'launcher_search'
    | 'shared_url'
    | 'unknown'
  share_id?: string
  search_id?: string
  search_session_id?: string
  /**
   * Kind of file that carried the workflow. Set only for `file_drop` opens.
   */
  file_kind?: DroppedFileKind
  /**
   * Whether Alt/Option was held during the drop. Set only for `file_drop` opens.
   */
  alt_held?: boolean
}

export type DroppedFileKind = 'json' | 'image' | 'video' | 'audio' | 'other'

export interface EnterLinearMetadata {
  source?: string
}

export type WorkflowLinkOutOfSyncReason =
  | 'no_sidebar_path'
  | 'name_ambiguous'
  | 'file_missing'
  | 'content_mismatch'
  | 'unknown'

export type WorkflowLinkOpenedMetadata =
  | {
      outcome: 'opened' | 'not_found' | 'error'
      workspace_id: string | null
    }
  | {
      outcome: 'out_of_sync'
      reason: WorkflowLinkOutOfSyncReason
      workspace_id: string | null
    }

export interface WorkflowSavedMetadata {
  is_app: boolean
  is_new: boolean
}

export interface DefaultViewSetMetadata {
  default_view: 'app' | 'graph'
}

type ShareFlowStep =
  | 'dialog_opened'
  | 'save_prompted'
  | 'link_created'
  | 'link_copied'

export interface ShareFlowMetadata {
  step: ShareFlowStep
  source?: 'app_mode' | 'graph_mode'
  share_id?: string
  view_mode: AppMode
  is_app_mode: boolean
}

export interface ShareLinkOpenedMetadata {
  share_id: string
  is_authenticated: boolean
  view_mode: AppMode
  is_app_mode: boolean
}

/**
 * Workflow open metadata
 */
/**
 * Enumerated sources for workflow open/import actions.
 */
export type WorkflowOpenSource = NonNullable<
  WorkflowImportMetadata['open_source']
>

/**
 * Template library metadata
 */
export interface TemplateLibraryMetadata {
  source:
    | 'sidebar'
    | 'menu'
    | 'command'
    | 'appbuilder'
    | 'first_run_nudge'
    | 'new_tab'
}

/**
 * Template library closed metadata
 */
export interface TemplateLibraryClosedMetadata {
  template_selected: boolean
  time_spent_seconds: number
}

/**
 * Page visibility metadata
 */
export interface PageVisibilityMetadata {
  visibility_state: 'visible' | 'hidden'
  agent_panel_open: boolean
}

/**
 * Tab count metadata
 */
export interface TabCountMetadata {
  tab_count: number
}

/**
 * Shell layout snapshot, sent once per session when the app is ready
 */
export interface ShellLayoutMetadata {
  view_mode: AppMode
  is_app_mode: boolean
  dock_state: ActionbarDockState
  actionbar_position: string
  active_sidebar_tab: string | null
  right_side_panel_open: boolean
  bottom_panel_open: boolean
  open_workflow_tabs: number
}

/**
 * Settings change metadata
 */
export interface SettingChangedMetadata {
  setting_id: string
  previous_value?: unknown
  new_value?: unknown
}

/**
 * Node search metadata
 */
export interface NodeSearchMetadata {
  query: string
}

/**
 * Search query metadata. One event per debounced query change across
 * each search surface.
 */
export type SearchSurface =
  | 'node_modal'
  | 'node_sidebar'
  | 'apps'
  | 'templates'
  | 'settings'
  | 'model_browser'
  | 'model_sidebar'

export interface SearchQueryMetadata {
  surface: SearchSurface
  query: string
  query_length: number
  result_count: number
  has_results: boolean
}

/**
 * Node added metadata. `source` indicates how the user initiated the add.
 * `file_drop` / `file_drop_alt`: a dropped media file added as a Load node
 * (`_alt` when Alt was held).
 * `agent_live_turn`: a node the in-app Agent added to the open canvas during
 * a live turn.
 * Bulk additions during workflow load are excluded — workflow_imported
 * already covers that.
 */
export type NodeAddSource =
  | 'sidebar_drag'
  | 'asset_browser'
  | 'search_modal'
  | 'paste'
  | 'file_drop'
  | 'file_drop_alt'
  | 'programmatic'
  | 'agent_live_turn'
  | 'unknown'

export interface NodeAddedMetadata {
  node_type: string
  source: NodeAddSource
}

/**
 * Node search result selection metadata
 */
export interface NodeSearchResultMetadata {
  node_type: string
  last_query: string
}

/**
 * Template filter tracking metadata
 */
export interface TemplateFilterMetadata {
  search_query?: string
  selected_models: string[]
  selected_use_cases: string[]
  selected_runs_on: string[]
  sort_by:
    | 'relevance'
    | 'default'
    | 'recommended'
    | 'popular'
    | 'alphabetical'
    | 'newest'
    | 'vram-low-to-high'
    | 'model-size-low-to-high'
  filtered_count: number
  total_count: number
}

/**
 * UI button click tracking metadata
 */
export interface UiButtonClickMetadata {
  button_id: string
  element_group: string
  /** Set on a click that opens Platform: the same id rides the link as `correlation_id`, so Platform's arrival joins this click. */
  correlation_id?: string
}

export type RunOnCloudHandoffAction =
  | 'use_local_agent'
  | 'open_in_claude'
  | 'open_in_codex'
  | 'copy_prompt'

export type LocalMcpClient = 'claude_code' | 'claude_desktop' | 'cursor'

export type LocalMcpPathAction = 'copy_install' | 'copy_config' | 'open_docs'

export type LocalMcpDesktopToolsFailure = 'unavailable' | 'rejected'

/**
 * Funnel for the Comfy MCP connect surface on local installs:
 * exposed -> opened -> path_selected -> connected.
 */
export type LocalMcpTelemetryEvent =
  | {
      readonly name: typeof TelemetryEvents.LOCAL_MCP_EXPOSED
      readonly properties: Record<never, never>
    }
  | {
      readonly name: typeof TelemetryEvents.LOCAL_MCP_OPENED
      readonly properties: Record<never, never>
    }
  | {
      readonly name: typeof TelemetryEvents.LOCAL_MCP_PATH_SELECTED
      readonly properties: {
        readonly client?: LocalMcpClient
        readonly action: LocalMcpPathAction
      }
    }
  | {
      readonly name: typeof TelemetryEvents.LOCAL_MCP_CONNECTED
      readonly properties: {
        /** The `comfy_usage_source` the MCP-submitted job was attributed to. */
        readonly usage_source: string
        /** Whether the surface had been opened in this session first. */
        readonly panel_opened_this_session: boolean
      }
    }
  | {
      readonly name: typeof TelemetryEvents.LOCAL_MCP_DESKTOP_TOOLS_FAILED
      readonly properties: {
        readonly reason: LocalMcpDesktopToolsFailure
      }
    }

export type RunOnCloudTelemetryEvent =
  | {
      readonly name: typeof TelemetryEvents.RUN_ON_CLOUD_DIALOG_SHOWN
      readonly properties: {
        readonly source: 'cloud_button' | 'errors_panel'
        /** One id per cloud button dialog. The same id is on its `check_started`, its close and its first Deploy on Platform click; `check_failed` does not carry it. */
        readonly correlation_id?: string
      } & (
        | { readonly state: 'consent' }
        | {
            readonly state: 'ready'
            readonly asks_to_sign_in: boolean
            readonly unchecked_input_count: number
          }
        | { readonly state: 'deploy_setup' }
        | {
            readonly state: 'missing_models'
            readonly missing_model_count: number
          }
      )
    }
  | {
      readonly name: typeof TelemetryEvents.RUN_ON_CLOUD_CHECK_FAILED
      readonly properties:
        | {
            readonly reason:
              | 'no_verdict'
              | 'empty_workflow'
              | 'unreachable'
              | 'busy'
              | 'workspace'
              | 'too_big'
              | 'outdated'
              | 'unreadable'
              | 'switched_off'
          }
        | {
            readonly reason: 'unreadable_model_loader'
            readonly node_type: string
          }
    }
  | {
      readonly name: typeof TelemetryEvents.RUN_ON_CLOUD_SAVE_FIRST_BLOCKED
      readonly properties: {
        readonly action: RunOnCloudHandoffAction
        readonly reason: 'unsaved' | 'modified'
      }
    }
  | {
      readonly name: typeof TelemetryEvents.RUN_ON_CLOUD_DIALOG_CLOSED
      readonly properties: {
        readonly source: 'cloud_button'
        /** The last screen the dialog showed before it closed; `consent` is the ask before the check. */
        readonly state:
          | 'consent'
          | 'checking'
          | 'ready'
          | 'deploy_setup'
          | 'missing_models'
        /** `done` when a card opened Cloud, Platform or an agent and closed itself; `dismissed` when the user pressed a card's close control; `closed` for any other close (Escape, a click outside, or the app closing it). */
        readonly outcome: 'done' | 'dismissed' | 'closed'
        readonly correlation_id: string
      }
    }
  | {
      readonly name: typeof TelemetryEvents.RUN_ON_CLOUD_CHECK_STARTED
      readonly properties: {
        readonly source: 'cloud_button'
        /** `button` when the user pressed Check compatibility; `remembered` when the check started on its own because they chose "Don't ask again" before. */
        readonly trigger: 'button' | 'remembered'
        /** Whether "Don't ask again" was ticked on this click. Always false for `remembered`. */
        readonly dont_ask_again: boolean
        readonly correlation_id: string
      }
    }
  | {
      readonly name: typeof TelemetryEvents.RUN_ON_CLOUD_PLATFORM_TAB_BLOCKED
      readonly properties: {
        readonly correlation_id: string
      }
    }

export type CustomDeploymentEntry =
  | 'extensions'
  | 'run_on_row'
  | 'pencil'
  | 'set_up'
  | 'workflow_dialog'
  | 'overview_dialog'
  | 'model_library'
  | 'preinstall'
  | 'errors_panel'
  | 'issues_toast'
  | 'run_button'

export type CustomDeploymentStep =
  | 'new'
  | 'update'
  | 'nodes'
  | 'models'
  | 'preinstall'

export type CustomDeploymentLink = 'build_on_platform' | 'manage_deployments'

export type CustomDeploymentOfferSurface = 'dialog' | 'issues_toast'

export type CustomDeploymentOfferKind = 'create' | 'switch'

export type CustomDeploymentOfferBasis =
  | 'check'
  | 'editor_missing_list'
  | 'no_builds'

export type CustomDeploymentSwitchTarget = 'comfy_cloud' | 'deployment'

export type CustomDeploymentFailedStep = 'build' | 'deploy' | 'unknown'

export type CustomDeploymentSwitchVia =
  | 'run_on'
  | 'build_offer'
  | 'issues_panel'
  | 'build_ready'

interface CustomDeploymentOfferProperties {
  readonly surface: CustomDeploymentOfferSurface
  readonly offer: CustomDeploymentOfferKind
  readonly basis: CustomDeploymentOfferBasis
  readonly workspace_id: string | null
}

export type BuilderExitReason =
  | 'close_button'
  | 'page_unload'
  | 'back_to_cloud'
  | 'dismissed'
  | 'build_started'
  | 'open_on_platform'
export type BuilderCompatibility =
  | 'empty'
  | 'supported'
  | 'unsupported'
  | 'unknown'
export type BuilderGuidance = 'empty' | 'cloud' | 'none'

export type CustomDeploymentTelemetryEvent =
  | {
      readonly name: typeof TelemetryEvents.CUSTOM_DEPLOYMENT_DIALOG_EXITED
      readonly properties: {
        readonly entry: CustomDeploymentEntry
        readonly workspace_id: string | null
        readonly builder_session_id: string | null
        readonly reason: BuilderExitReason
        readonly had_user_action: boolean | null
        readonly continued: boolean | null
        readonly cloud_compatibility: BuilderCompatibility
        readonly guidance_shown: BuilderGuidance
      }
    }
  | {
      readonly name: typeof TelemetryEvents.CUSTOM_DEPLOYMENT_DIALOG_OPENED
      readonly properties: {
        readonly entry: CustomDeploymentEntry
        readonly step: CustomDeploymentStep
        readonly workspace_id: string | null
        readonly deployment_id: string | null
      }
    }
  | {
      readonly name: typeof TelemetryEvents.CUSTOM_DEPLOYMENT_CREATE_CLICKED
      readonly properties: {
        readonly kind: 'new' | 'update'
        readonly workspace_id: string | null
        readonly deployment_id: string
        readonly release_id: string
        readonly build_id: string
        readonly version: number
      }
    }
  | {
      readonly name: typeof TelemetryEvents.CUSTOM_DEPLOYMENT_LINK_CLICKED
      readonly properties: {
        readonly kind: CustomDeploymentLink
        readonly workspace_id: string | null
      }
    }
  | {
      readonly name: typeof TelemetryEvents.CUSTOM_DEPLOYMENT_OFFER_SHOWN
      readonly properties: CustomDeploymentOfferProperties
    }
  | {
      readonly name: typeof TelemetryEvents.CUSTOM_DEPLOYMENT_OFFER_CLICKED
      readonly properties: CustomDeploymentOfferProperties
    }
  | {
      readonly name: typeof TelemetryEvents.CUSTOM_DEPLOYMENT_SWITCH_CLICKED
      readonly properties: {
        readonly via: CustomDeploymentSwitchVia
        readonly to: CustomDeploymentSwitchTarget
        readonly deployment_id: string | null
        readonly workspace_id: string | null
      }
    }
  | {
      readonly name: typeof TelemetryEvents.CUSTOM_DEPLOYMENT_BUILD_FAILED
      readonly properties: {
        readonly kind: 'new' | 'update'
        readonly failed: CustomDeploymentFailedStep
        readonly workspace_id: string | null
        readonly deployment_id: string | null
        readonly release_id: string
        readonly build_id: string
        readonly version: number
      }
    }

export type ProjectCountBucket = '0' | '1' | '2-5' | '6-20' | '21+'

export type ProjectSwitchOutcome = 'switched' | 'stayed' | 'failed'

export type ProjectUnsavedDialogChoice =
  | 'save_and_switch'
  | 'switch_without_saving'
  | 'stay'

export type ProjectMutationOutcome = 'succeeded' | 'failed'

export type ProjectFailureKind =
  | 'limit_reached'
  | 'not_available'
  | 'permission_denied'
  | 'project_frozen'
  | 'name_taken'
  | 'invalid_request'
  | 'not_workspace_member'
  | 'not_found'
  | 'unknown'

export type ProjectCreateBlockedReason = 'limit_reached' | 'frozen'

export type ProjectUpgradeSurface =
  | 'blocked_dialog'
  | 'limit_notice'
  | 'frozen_notice'

export type ProjectUpgradeOutcome = 'opened' | 'unavailable'

export type ProjectCopyOpenOutcome =
  | 'opened'
  | 'stayed'
  | 'not_found'
  | 'failed'

export type ProjectActionRefusedCode =
  | 'permission_denied'
  | 'project_frozen'
  | 'deployment_not_permitted'

export type ProjectActionRefusedSurface =
  | 'project_form'
  | 'workflows'
  | 'workflow_copy'
  | 'deployments'

export type ProjectRunTargetRepickSource = 'dialog' | 'menu' | 'auto'

export type ProjectRunTargetRepickOutcome = 'picked' | 'not_now'

export type ProjectRunTargetUnavailableReason = 'pick_gone' | 'nothing_allowed'

export type ProjectsTelemetryEvent =
  | {
      readonly name: typeof TelemetryEvents.PROJECTS_SWITCHER_OPENED
      readonly properties: {
        readonly project_count_bucket: ProjectCountBucket
      }
    }
  | {
      readonly name: typeof TelemetryEvents.PROJECTS_PROJECT_SWITCHED
      readonly properties: {
        readonly to_default: boolean
        readonly from_default: boolean
        readonly had_unsaved: boolean
        readonly outcome: ProjectSwitchOutcome
      }
    }
  | {
      readonly name: typeof TelemetryEvents.PROJECTS_UNSAVED_DIALOG_RESOLVED
      readonly properties: {
        readonly choice: ProjectUnsavedDialogChoice
        readonly unsaved_count_bucket: ProjectCountBucket
      }
    }
  | {
      readonly name: typeof TelemetryEvents.PROJECTS_PROJECT_CREATED
      readonly properties: {
        readonly outcome: ProjectMutationOutcome
        readonly name_left_default: boolean
        readonly member_count_bucket: ProjectCountBucket
        readonly failure_kind?: ProjectFailureKind
      }
    }
  | {
      readonly name: typeof TelemetryEvents.PROJECTS_PROJECT_UPDATED
      readonly properties: {
        readonly outcome: ProjectMutationOutcome
        readonly failure_kind?: ProjectFailureKind
      }
    }
  | {
      readonly name: typeof TelemetryEvents.PROJECTS_CREATE_BLOCKED_SHOWN
      readonly properties: {
        readonly reason: ProjectCreateBlockedReason
      }
    }
  | {
      readonly name: typeof TelemetryEvents.PROJECTS_UPGRADE_CLICKED
      readonly properties: {
        readonly surface: ProjectUpgradeSurface
        readonly outcome: ProjectUpgradeOutcome
      }
    }
  | {
      readonly name: typeof TelemetryEvents.PROJECTS_MANAGE_PROJECT_CLICKED
      readonly properties?: undefined
    }
  | {
      readonly name: typeof TelemetryEvents.PROJECTS_WORKFLOW_COPIED
      readonly properties: {
        readonly outcome: ProjectMutationOutcome
        readonly destination_is_default: boolean
      }
    }
  | {
      readonly name: typeof TelemetryEvents.PROJECTS_COPY_OPENED
      readonly properties: {
        readonly outcome: ProjectCopyOpenOutcome
      }
    }
  | {
      readonly name: typeof TelemetryEvents.PROJECTS_WORKFLOW_DELETED
      readonly properties: {
        readonly restorable: boolean
      }
    }
  | {
      readonly name: typeof TelemetryEvents.PROJECTS_OWNER_NOTICE_VIEWED
      readonly properties?: undefined
    }
  | {
      readonly name: typeof TelemetryEvents.PROJECTS_ACTION_REFUSED
      readonly properties: {
        readonly code: ProjectActionRefusedCode
        readonly surface: ProjectActionRefusedSurface
      }
    }
  | {
      readonly name: typeof TelemetryEvents.PROJECTS_RUN_TARGET_REPICKED
      readonly properties: {
        readonly source: ProjectRunTargetRepickSource
        readonly option_count_bucket: ProjectCountBucket
        readonly outcome: ProjectRunTargetRepickOutcome
      }
    }
  | {
      readonly name: typeof TelemetryEvents.PROJECTS_RUN_TARGET_FALLBACK_APPLIED
      readonly properties?: undefined
    }
  | {
      readonly name: typeof TelemetryEvents.PROJECTS_RUN_TARGET_UNAVAILABLE_SHOWN
      readonly properties: {
        readonly reason: ProjectRunTargetUnavailableReason
      }
    }

export type LineagePin = 'verified' | 'mismatch' | 'none' | 'unavailable'

export type LineageExportOutcome = 'downloaded' | 'limited' | 'failed'

export type LineageTelemetryEvent =
  | {
      readonly name: typeof TelemetryEvents.LINEAGE_PANEL_OPENED
      readonly properties: { readonly is_upload: boolean }
    }
  | {
      readonly name: typeof TelemetryEvents.LINEAGE_INPUTS_VIEWED
      readonly properties: {
        readonly recorded: boolean
        readonly ok_count: number
        readonly ambiguous_count: number
        readonly deleted_count: number
        readonly external_count: number
        readonly unavailable_count: number
      }
    }
  | {
      readonly name: typeof TelemetryEvents.LINEAGE_PIN_VIEWED
      readonly properties: {
        readonly pin: LineagePin
        readonly has_version: boolean
      }
    }
  | {
      readonly name: typeof TelemetryEvents.LINEAGE_EXPORT_CREATED
      readonly properties: { readonly outcome: LineageExportOutcome }
    }

/**
 * In-App Agent message rating metadata (PM-98). `vote` is null when the user retracts a
 * prior thumb, which the eval pipeline records as a retraction rather than dropping.
 */
export interface AgentMessageFeedbackMetadata extends Record<string, unknown> {
  message_id: string
  turn_id: string
  vote: 'up' | 'down' | null
  workflow_id: string | null
}

export type AgentPanelCloseSource =
  | 'close_button'
  | 'workflow_switch'
  | 'topbar_button'
  | 'pagehide'

/** Carried by every start-screen event: whether the Recent list had rows, rather than popular templates. */
export interface NewTabContext {
  has_recents: boolean
}
export interface NewTabScreenShownMetadata
  extends Record<string, unknown>, NewTabContext {
  /** True when the user came back to a start-screen tab it was already shown on. */
  is_return: boolean
}
export type NewTabAction =
  | 'templates'
  | 'open_file'
  | 'ask_agent'
  | 'agent_sent'
  | 'empty_workflow'
  | 'recent'
  | 'popular_template'
  | 'search_opened'
  | 'search_result'
  | 'search_ask_agent'
  | 'search_abandoned'
  | 'see_all'
  | 'dismiss_esc'
  | 'dismiss_double_click'
/** Detail for an action: a pick's 1-based position, search section and open-tab state, or for agent_sent whether agent consent came before the Ask agent click. */
export interface NewTabActionDetails {
  position?: number
  section?: 'recent' | 'templates'
  is_open_tab?: boolean
  already_consented?: boolean
}
export interface NewTabActionMetadata
  extends Record<string, unknown>, NewTabContext, NewTabActionDetails {
  action: NewTabAction
}

export interface AgentCompareMetadata extends Record<string, unknown> {
  kind: 'upscale' | 'edit'
  surface: 'chat'
}

export interface AgentCompareInspectedMetadata extends AgentCompareMetadata {
  max_zoom_bucket: '1' | '2-4' | '>4'
}

export interface AgentPanelOpenedMetadata extends Record<string, unknown> {
  source:
    | 'restored'
    | 'topbar_button'
    | 'automatic_consent'
    | 'activation'
    | 'error_context'
    | 'cloud_button'
    | 'help_center'
    | 'selection_toolbox'
    | 'job_failure'
    | 'node_search'
    | 'template_search'
    | 'model_search'
    | 'download_failure'
    | 'new_tab'
  /** Sign-in state at open; `unknown` while auth is still starting. */
  auth_state: AgentPanelAuthState
}
export type AgentPanelAuthState = 'signed_in' | 'signed_out' | 'unknown'
export type AgentConsentNotOfferedReason =
  | 'first_run_screen'
  | 'tour_active'
  | 'dialog_open'
  | 'boot_undecided'
  | 'storage_unavailable'
  /** A new local user's first session: the Agent waits for the next launch. */
  | 'first_session_deferred'
export interface AgentConsentNotOfferedMetadata extends Record<
  string,
  unknown
> {
  reason: AgentConsentNotOfferedReason
}
/**
 * Why an automatic consent offer ended without making the offer or naming a
 * surface that holds it. Query by `exit`; see the Agent README.
 */
export type AgentConsentOfferExit =
  /** The stored consent read has not settled, so consent is unknown. */
  | 'consent_unresolved'
  /** The stored consent read rejected. */
  | 'consent_read_failed'
  /** Consent is already stored for this scope, so no card is needed. */
  | 'consent_already_accepted'
  /** Another offer attempt for this page load has not finished. */
  | 'offer_in_flight'
  /** The card has already been on screen for this scope this page load. */
  | 'card_already_seen'
  /** This launch is past the panel's automatic-open launches. */
  | 'activation_window_complete'
  | 'host_declined'
  /** The first-run startup probe rejected. */
  | 'startup_probe_failed'
  /**
   * The consent scope moved while it was being resolved - a different account,
   * a workspace transition, or a switch that started - so the read that would
   * have decided whether to ask was never made. `request` stage only.
   */
  | 'scope_changed_before_read'
  /**
   * Resolving the consent scope raised. The account or the workspace went away
   * between the offer decision and the request. `request` stage only.
   */
  | 'scope_probe_failed'
  /**
   * The consent scope moved while the stored-consent read was in flight, so the
   * answer that came back belonged to a scope that is no longer current.
   * `request` stage only.
   */
  | 'scope_changed_after_read'
  /**
   * The card was asked for and the dialog closed before it rendered, so there
   * is no `agent_consent_shown` and no outcome to record against one. `request`
   * stage only.
   */
  | 'card_closed_before_mount'
/**
 * Which link in the offer chain exited. The same condition is checked at more
 * than one of these - the pair (`exit`, `stage`) is what identifies a single
 * exit in the code, so neither property is readable on its own.
 */
export type AgentConsentOfferStage =
  /** `loadConsentIfEligible` - before the consent read, or on its result. */
  | 'load'
  /** Waiting on the first-run startup decision. */
  | 'startup'
  /** `offerConsentUnprompted` - the offer attempt itself. */
  | 'offer'
  /** The consent request itself, after the chain has decided to ask. */
  | 'request'
export interface AgentConsentOfferExitedMetadata extends Record<
  string,
  unknown
> {
  exit: AgentConsentOfferExit
  stage: AgentConsentOfferStage
  /**
   * Whether a hold was armed at the moment of the exit, i.e. whether this page
   * load still has a queued retry. False on an owed-and-not-made exit means the
   * offer is gone for this page load with nothing scheduled to bring it back.
   *
   * Two qualifications, both from the `request` stage. It is **structurally
   * false** there: the offer drops the hold immediately before requesting, and
   * the only thing that re-arms it is the `canShow` hook, which runs after
   * every `request` exit. And the hold is not the only wake-up - `withConsent`
   * settling re-drives the chain when the identity changed - so on the two
   * `scope_changed_*` exits a retry does happen, by a mechanism this property
   * does not describe.
   */
  retry_armed: boolean
  /**
   * Which surface asked. Set **only** at the `request` stage, which is the one
   * stage reachable from the topbar button as well as the automatic offer;
   * every other stage is inside `offerConsentUnprompted` and automatic by
   * construction. A query about automatic offers must therefore either restrict
   * to `stage != 'request'` or filter `trigger = 'first_load'` - counting the
   * `request` stage unsplit mixes a user-initiated click into the automatic
   * denominator.
   */
  trigger?: AgentConsentTrigger
}
export type AgentOnboardingNotShownMetadata =
  | { reason: 'app_mode' | 'tour_active' | 'dialog_open' }
  | { reason: 'target_missing'; step: number }
export type AgentSendGate = 'composer' | 'consent' | 'coach'
export type AgentComposerDropReason =
  | 'cannot_submit'
  | 'submission_pending'
  | 'no_target'
  | 'empty'
  | 'attachment_uploading'
/**
 * The session refused a submitted send: `send_busy` while another is in
 * flight, `target_unavailable` when its workflow target changed or has no canvas.
 */
export type AgentSessionRefusalReason = 'send_busy' | 'target_unavailable'
/** `not_completed`: the consent flow ended without accept, decline or dismiss. */
export type AgentConsentDropReason =
  | 'declined'
  | 'dismissed'
  | 'not_completed'
  | 'panel_closed'
export type AgentCoachReleaseReason =
  | 'finished'
  | 'skipped'
  | 'elsewhere'
  | 'stalled'
  | 'deferred_app_mode'
  | 'deferred_tour_active'
  | 'deferred_dialog_open'
export type AgentCoachDropReason =
  | 'panel_closed'
  | 'consent_cleared'
  | 'identity_changed'
type AgentSendGateOutcome =
  | {
      gate: 'composer'
      outcome: 'dropped'
      reason: AgentComposerDropReason
      client_message_id: null
      held_ms: null
    }
  | {
      gate: 'composer'
      outcome: 'dropped'
      reason: AgentSessionRefusalReason
      client_message_id: string | null
      held_ms: null
    }
  | {
      gate: 'consent' | 'coach'
      outcome: 'held'
      reason: null
      client_message_id: string
      held_ms: null
    }
  | {
      gate: 'consent'
      outcome: 'released'
      reason: 'accepted'
      client_message_id: string
      held_ms: number
    }
  | {
      gate: 'consent'
      outcome: 'dropped'
      reason: AgentConsentDropReason
      client_message_id: string
      held_ms: number
    }
  | {
      gate: 'coach'
      outcome: 'released'
      reason: AgentCoachReleaseReason
      client_message_id: string
      held_ms: number
    }
  | {
      gate: 'coach'
      outcome: 'dropped'
      reason: AgentCoachDropReason
      client_message_id: string
      held_ms: number
    }
/**
 * A first-send gate outcome, joinable to `app:agent_message_sent` by
 * `client_message_id`.
 */
export type AgentSendGatedMetadata = AgentSendGateOutcome & {
  thread_id: string | null
  /** Page load id, also sent on the agent feedback form. */
  client_session_id: string
}
export type FirstRunScreenDismissMethod =
  | 'start_blank'
  | 'escape'
  | 'template_selected'
  | 'user_changed'
/** Emitted once when the Getting Started screen transitions from visible to hidden. */
export interface FirstRunScreenDismissedMetadata extends Record<
  string,
  unknown
> {
  method: FirstRunScreenDismissMethod
  visible_duration_ms: number | null
}
export interface AgentPanelClosedMetadata extends Record<string, unknown> {
  source: AgentPanelCloseSource
  open_duration_ms: number | null
}
/** How far the open panel got before its content was drawn. */
export type AgentPanelRenderStage =
  | 'dock_unresolved'
  | 'root_unresolved'
  | 'root_resolved_not_mounted'
export interface AgentPanelRenderStalledMetadata extends Record<
  string,
  unknown
> {
  stage: AgentPanelRenderStage
}
export interface AgentEntryButtonClickedMetadata extends Record<
  string,
  unknown
> {
  resulting_state: 'opened' | 'closed'
}
export type AgentConsentTrigger =
  | 'first_load'
  | 'button_click'
  | 'first_message'
export interface AgentConsentShownMetadata extends Record<string, unknown> {
  trigger: AgentConsentTrigger
}
/**
 * How a consent card that was on screen ended, plus the moment consent becomes
 * stored. It used to carry only the two deciding values, which left a card that
 * was shown and then went quiet covering three different endings at once - a
 * dismissal, an acceptance whose save did not stick, and a signed-out
 * acceptance whose sign-in was abandoned. Those are now named, and
 * `save_error_shown` separates giving up after a failed save from walking away.
 *
 * **Only `accepted` means consent is stored.** That was this event's whole
 * meaning before the other values existed, so any query that counted it as "a
 * decision that stuck" must now filter `decision = 'accepted'`, and one that
 * wants "the user answered" wants `decision in ('accepted', 'rejected')`.
 *
 * **The pairing with `agent_consent_shown`, exactly.** For a signed-in user -
 * the whole cloud population - every impression ends in exactly one of these,
 * so an impression with no outcome is a defect rather than a dismissal. In the
 * signed-out (local) flow the card is only the first half: it ends at
 * `accepted_pending_sign_in`, and `accepted` follows separately if the sign-in
 * and the real save land. So `accepted` is the one value that is not always the
 * card's own ending, which is how it keeps meaning "consent is stored".
 */
export type AgentConsentDecision =
  /** Accepted, and the acceptance is durably stored. */
  | 'accepted'
  /** Declined on the card. Nothing is stored; the card can be offered again. */
  | 'rejected'
  /**
   * Closed without deciding - Escape, the overlay mask, or a programmatic close
   * such as navigation. Distinguishing this from `accept_not_persisted` is the
   * difference between the user walking away and the product failing them.
   */
  | 'dismissed'
  /**
   * Accepted, and the write did not stick without raising: the scope moved
   * mid-save or the workspace auth header was gone. The user believes they
   * consented and no consent exists.
   */
  | 'accept_not_persisted'
  /**
   * Accepted the card in the signed-out flow, where the card is only the first
   * half: a sign-in and a real save still have to land before consent exists,
   * and they report `accepted` themselves when they do. So this value with no
   * later `accepted` is an abandoned sign-in, which is the third case this
   * event could not previously name.
   */
  | 'accepted_pending_sign_in'
export interface AgentConsentResolvedMetadata extends Record<string, unknown> {
  decision: AgentConsentDecision
  /**
   * Whether the card had already shown a save error when it reached this
   * outcome. A raised save leaves the card open and retryable, so its ending is
   * one of the values above rather than an outcome of its own - this is what
   * tells "dismissed after the save failed" from "dismissed without trying",
   * and marks an `accepted` that only landed on a retry.
   */
  save_error_shown: boolean
}
export type AgentOnboardingAction = 'next' | 'finish' | 'skip'
export type AgentOnboardingCard = 'intro' | 'workflow' | 'history'
/**
 * `step` is 1-based and matches the "Step N of M" indicator on the card.
 * `finish` marks completion, so the gap from `agent_onboarding_shown` is the
 * onboarding time. `card` is the stable identity to funnel on, since `step`
 * shifts when cards change. `total` is the tour length at the time of the event.
 */
export interface AgentOnboardingStepMetadata extends Record<string, unknown> {
  step: number
  card: AgentOnboardingCard
  total: number
  action: AgentOnboardingAction
}
/**
 * Where the composer's text came from, by the affordance that put it there:
 * `suggestion` is an empty-state suggestion chip, `edited` is an earlier prompt
 * reopened through the conversation's edit action, and `typed` is everything
 * the user wrote themselves. Each send falls into exactly one — a chip the user
 * then reworded stays `suggestion`, because the chip is still what it came from.
 */
export type AgentInputMethod =
  | 'typed'
  | 'suggestion'
  | 'edited'
  | 'error_context'
  | 'selection_toolbox'
  | 'selection_toolbox_suggestion'
/**
 * A starter prompt by the slot it occupies in the empty state, not by the text
 * it shows: the copy is owned elsewhere and changes without the funnel
 * changing. `unregistered` means the rendered set is larger than this union —
 * a prompt was appended to either English distribution list without a matching
 * entry in `starterPrompts.ts`, so that extra chip reads as an unmapped slot.
 */
export type AgentStarterPromptId =
  | 'slot_1'
  | 'slot_2'
  | 'slot_3'
  | 'slot_4'
  | 'slot_5'
  | 'fix_issues'
  | 'unregistered'
/**
 * Where the free-use notice was placed, for the DES-1221 placement experiment.
 *
 * Deliberately the PostHog variant keys verbatim: the analysis joins this property to
 * `$feature/agent-free-use-message-placement`, and a translation layer between
 * the two is one more place for the arms to drift apart.
 */
export const AGENT_FREE_USE_PLACEMENTS = [
  'top-banner',
  'near-composer',
  'above-input',
  'inside-input',
] as const
export type AgentFreeUsePlacement = (typeof AGENT_FREE_USE_PLACEMENTS)[number]
export type AgentFreeUseVariant = 'control' | AgentFreeUsePlacement
export interface AgentFreeUseExposureMetadata extends Record<string, unknown> {
  placement: AgentFreeUseVariant
  '$feature/agent-free-use-message-placement': AgentFreeUseVariant
}
/**
 * Which starter-prompt selection strategy produced the rendered set, for the
 * PM-2334 personalization experiment. Deliberately the PostHog variant keys
 * verbatim, as with the placement arms: the analysis joins this to
 * `$feature/agent-starter-prompt-personalization`, and a translation layer
 * between the two is one more place for the arms to drift apart.
 */
export type AgentStarterPromptStrategy =
  | 'static'
  | 'profile'
  | 'canvas'
  | 'profile_canvas'
/**
 * One rendered starter-prompt set, with the inputs that chose it. Fires in the
 * static baseline too, so the denominator exists before any arm is served, and
 * so a broken profile or canvas read is visible without a treatment.
 *
 * Carries no `$feature/` property while the flag is inactive: a resolution with
 * `assignment_source: 'inactive'` or `'qa-override'` is not an assignment, and
 * tagging it as one would enrol the baseline into the experiment.
 */
export interface AgentStarterPromptPersonalizationMetadata extends Record<
  string,
  unknown
> {
  strategy: AgentStarterPromptStrategy
  /** `inactive` is the unassigned static baseline; `qa-override` is an employee override. */
  assignment_source: 'inactive' | 'qa-override'
  /**
   * Whether the rendered set actually differs from the static baseline. A
   * profile strategy with no readable survey still renders the baseline, so
   * strategy alone cannot say whether anything was personalized.
   */
  personalization_applied: boolean
  /** `unavailable` covers a missing, empty, unreadable, or unrecognized survey. */
  profile_source: 'survey' | 'unavailable'
  /** Whether the targeted graph held at least one node when the set was chosen. */
  canvas_presence: 'empty' | 'present'
  /** Copy-catalog version, so a rewritten catalog is not read as a better arm. */
  catalog_version: string
  /** Size of the rendered set, so a set that grew or shrank is visible. */
  prompt_count: number
  /** The locale the copy was resolved in; the V2 catalog is English-only. */
  locale: string
}
export type AgentCreditUsageVariant = 'control' | 'treatment'
export interface AgentCreditUsageExposureMetadata extends Record<
  string,
  unknown
> {
  variant: AgentCreditUsageVariant
  '$feature/agent-credit-usage-summary': AgentCreditUsageVariant
}
/**
 * Interactions with the notice itself. This event adds what the existing
 * outcome events cannot say: whether the notice was actually on screen in its
 * assigned arm, and what the viewer did with it.
 */
export interface AgentFreeUseNoticeMetadata extends Record<string, unknown> {
  action: 'shown' | 'dismissed' | 'learn_more_clicked'
  placement: AgentFreeUsePlacement
}
export interface AgentCreditTransitionNoticeMetadata extends Record<
  string,
  unknown
> {
  action: 'shown' | 'dismissed'
}
export interface AgentStarterPromptClickedMetadata extends Record<
  string,
  unknown
> {
  prompt_id: AgentStarterPromptId
  /** Slot position, so a reorder is visible rather than silently re-labeling. */
  prompt_index: number
  /** Size of the rendered set, so a set that grew or shrank is visible too. */
  prompt_count: number
  /**
   * How many of that set the viewer could actually see. A panel narrower than
   * 460px hides everything past the third chip with a container query, so this
   * is 3 there and `prompt_count` elsewhere. Deliberately not folded into
   * `prompt_count`: that field has to keep meaning "set size", and a reader
   * cannot otherwise tell a shrunken set from a narrow panel.
   */
  visible_prompt_count: number
  /**
   * FNV-1a of the *displayed* text, 8 hex chars. Here so a copy change under a
   * stable `prompt_id` is detectable — without it, a before/after read cannot
   * tell a better slot from a rewritten one. Not the text itself (job `Don't`
   * #3), and not reversible.
   */
  prompt_text_hash: string
  /** The i18n locale that produced `prompt_text_hash`; two locales are two hashes of one prompt. */
  locale: string
  /**
   * Minted per click. Carried onto every `app:agent_message_sent` attempt
   * attributable to this click as `starter_prompt_click_id`. Retries mint a
   * new `client_message_id` but retain this id, so click conversion must count
   * distinct `starter_prompt_click_id` values rather than send events. A click
   * with no matching send attempt never converted.
   */
  click_id: string
  /**
   * Whether the composer was empty when the chip was clicked. Inserting
   * appends, so `false` means the submitted text is a mix of this prompt and
   * something else — do not read those as a clean per-prompt outcome.
   */
  draft_was_empty: boolean
}
export interface ProactiveGreetingTelemetryContext {
  user_id: string
  workspace_id: string
  group_key: string
  variant: 'control' | 'generic' | 'canvas-prefill' | 'canvas-only'
}

export interface ProactiveGreetingEnrolledMetadata extends ProactiveGreetingTelemetryContext {
  canvas_state: 'empty' | 'workflow'
  copy_locale?: string
}

export interface AgentMessageSentMetadata extends Record<string, unknown> {
  proactive_greeting?: ProactiveGreetingTelemetryContext
  attachment_count: number
  node_tag_count: number
  skill_count: 0 | 1
  /**
   * The thread the message was posted into, `null` when it starts a new one —
   * the backend mints that id in its acknowledgement, after this event fires.
   */
  thread_id: string | null
  /** The targeted workflow's cloud id, `null` when the tab has none yet. */
  workflow_id: string | null
  /**
   * Minted client-side, one per send attempt, so duplicate deliveries of this
   * event collapse onto one message. A retry after a failed send is a new
   * attempt and gets a new id.
   *
   * Also sent to the backend on the turn POST (`client_message_id`), which
   * echoes it onto its own `agent_turn_started` event. That is what makes this
   * the join key for the message → turn step: the backend's `turn_id` is minted
   * after the POST arrives, so it can never appear on this event, and
   * `thread_id` is `null` for the first message in a thread — precisely the
   * sends that matter most to activation. An older server that ignores the field
   * leaves the correlation unknown for that turn, which is a gap in the read and
   * never a failed send.
   */
  client_message_id: string
  input_method: AgentInputMethod
  /**
   * Which starter prompt supplied this draft, `null` when none did. The last
   * chip clicked before the send wins, because inserting appends and the send
   * is one message. Starter-prompt suggestions always carry a non-null ID and
   * use `input_method: 'suggestion'`.
   */
  starter_prompt_id: AgentStarterPromptId | null
  /** `click_id` of the `app:agent_starter_prompt_clicked` this send came from, `null` when typed. */
  starter_prompt_click_id: string | null
  /** Canvas stale cause at dispatch. Null means no stale cause was reported. */
  canvas_stale_cause: AgentSendCanvasStaleCause | null
  /** Root nodes in the draft the turn request carried, `null` when no draft was sent. */
  canvas_node_count: number | null
  /** Root nodes on the live canvas when the targeted bound tab is on screen, else `null`. */
  canvas_live_node_count: number | null
  /** A recorded edit left the targeted tab empty since the previous send (agent projections excluded). */
  canvas_cleared_since_last_send: boolean
  /** Source of the edit that emptied the targeted tab since the previous send; omitted when it did not empty. */
  canvas_emptied_by?: AgentCanvasEmptiedBy
}
/** Edit source that left an Agent-bound tab empty. */
export type AgentCanvasEmptiedBy = 'local' | 'undo_redo' | 'load' | 'agent'
/** Stale causes reported by the Agent follower. */
export type AgentSendCanvasStaleCause =
  | 'doc_reset'
  | 'schema_error'
  | 'doc_gap'
  | 'socket_closed'
  | 'tab_inactive'
  | 'projection_failed'
/** Where a node reference was added from: the `@` picker or the + menu's Nodes picking mode. */
export type AgentNodeTagSource = 'mention_picker' | 'plus_menu'
export interface AgentNodeTaggedMetadata extends Record<string, unknown> {
  source: AgentNodeTagSource
  /** Nodes this one action referenced: always 1 from the `@` picker, can be more from a box select. */
  node_count: number
}
export type AgentSkillSelectionSource =
  | 'slash_picker'
  | 'add_menu'
  | 'skills_button'
/** Whether a picked skill is a Comfy built-in or one of the user's own skills. Never carries the skill name. */
export type AgentSkillKind = 'built_in' | 'user'
export interface AgentSkillSelectedMetadata extends Record<string, unknown> {
  source: AgentSkillSelectionSource
  skill_kind: AgentSkillKind
}
export type AgentSkillSaveMode = 'add' | 'edit'
export type AgentSkillSaveOutcome =
  | 'saved'
  | 'rejected'
  | 'budget_full'
  | 'unavailable'
  | 'other'
export interface AgentSkillSavedMetadata extends Record<string, unknown> {
  mode: AgentSkillSaveMode
  outcome: AgentSkillSaveOutcome
}
export interface AgentAttachButtonClickedMetadata extends Record<
  string,
  unknown
> {
  method: 'menu' | 'drag_drop' | 'paste'
}
export interface AgentWorkflowAppliedMetadata extends Record<string, unknown> {
  workflow_id: string
  target: 'active_tab_switch' | 'active_tab_open'
}
export type AgentGraphProjectionStage =
  | 'received_no_graph'
  | 'applied'
  | 'applied_deferred'
  | 'discarded'
  | 'reverted'
  | 'read_back'

/**
 * Projection telemetry for agent and actorless frames and for reverted human
 * batches. `op_id` is the join key; no actor, node, widget, workflow or prompt
 * identifier is sent.
 */
export interface AgentGraphProjectionMetadata extends Record<string, unknown> {
  /**
   * First non-empty op id of the frame, or of the rejected batch on
   * `reverted`. Not necessarily creator-owned: `reverted` carries the first
   * rejected HUMAN op id. `null` when the frame carried no op ids.
   */
  op_id: string | null
  /** How many non-empty op ids it carried; `op_id` is the first of them. */
  op_count: number
  sequence: number
  /**
   * - `received_no_graph` — delivered, nothing applied yet (no graph bound).
   * - `applied` — this frame applied. If earlier no-graph frames were still
   *   collected, the counts are the whole batch's, as on `applied_deferred`.
   * - `applied_deferred` — a batch flush applied this earlier no-graph frame.
   *   The counts are the WHOLE batch's and are repeated across its frames, so
   *   they must not be attributed to this `op_id` alone.
   * - `discarded` — the collected changes were thrown away without applying
   *   (own-echo discard, `doc_reset`, `schema_error`, scope disposal, follower
   *   replacement, rebind). All counts are zero: nothing reached the canvas, so
   *   the size of what was dropped is deliberately not reported under a count a
   *   dashboard would read as applied work.
   * - `reverted` — the host rejected a human batch and the document state it
   *   claimed was put back on the canvas. The counts are that revert's.
   * - `read_back` — the host acknowledged a human widget edit after a later
   *   remote value for the same widget had been held back, so that value was
   *   put on the canvas. `op_id` is the batch's first human op id. Counts how
   *   often the held-edit repair runs; without it the repair is silent.
   */
  stage: AgentGraphProjectionStage
  added_count: number
  /**
   * Newly reported document deletes. Excludes entries already reported on an
   * earlier pending frame, and replace-mode `removeAbsent` removals.
   */
  removed_count: number
  /**
   * Apply steps that threw, plus reported degradations that did not throw
   * (an unresolved link, a subgraph definition that failed to register).
   */
  apply_failure_count: number
  apply_failure_kinds?: string
}
export type AgentStopMethod = 'button' | 'escape'
export interface AgentStopClickedMetadata extends Record<string, unknown> {
  method: AgentStopMethod
  turn_id: string
  turn_elapsed_ms: number | null
}
export type AgentWorkflowBindSource = 'active_tab' | 'minted' | 'restored'
export interface AgentWorkflowBoundMetadata extends Record<string, unknown> {
  thread_id: string
  workflow_id: string
  prev_workflow_id: string | null
  bind_source: AgentWorkflowBindSource
}
/** Why the Agent chat showed "The target workflow is no longer available". */
export type AgentTargetUnavailableCause =
  | 'workflow_deleted'
  | 'restore_not_listed'
  | 'restore_gone'
  | 'restore_out_of_sync'
export interface AgentTargetUnavailableMetadata extends Record<
  string,
  unknown
> {
  cause: AgentTargetUnavailableCause
  workflow_id: string | null
  /** Whether startup tab restore had settled when the chat decided; null on delete. */
  startup_tab_restore_settled: boolean | null
}
export interface AgentRunApprovalShownMetadata extends Record<string, unknown> {
  ask_id: string
  turn_id: string
  workflow_id: string | null
}
/** The cost line a run approval card showed, for estimate-vs-charge comparison. */
export interface AgentRunCostEstimateShownMetadata extends Record<
  string,
  unknown
> {
  ask_id: string
  workflow_id: string | null
  min_credits: number
  max_credits: number
  priced_count: number
  per_unit_count: number
  unpriced_count: number
  coverage: 'complete' | 'partial' | 'none'
  is_lower_bound: boolean
  approximate: boolean
}
export type AgentRunApprovalDecision = 'run' | 'cancel' | 'open_workflow'
export interface AgentRunApprovalResolvedMetadata extends Record<
  string,
  unknown
> {
  ask_id: string
  turn_id: string
  decision: AgentRunApprovalDecision
  time_to_decide_ms: number
}
export interface AgentRunApprovalAnswerFailedMetadata extends Record<
  string,
  unknown
> {
  ask_id: string
  turn_id: string | null
}
/** Why an approval ask needed recovery: a dropped socket frame, or a fresh hydrate racing the row write. */
export type AgentRunApprovalRecoveryCause = 'reconnect' | 'hydrate'
export interface AgentRunApprovalRecoveryAttemptedMetadata extends Record<
  string,
  unknown
> {
  ask_id: string
  turn_id: string
  cause: AgentRunApprovalRecoveryCause
}
/** First result per attempt. Rates must exclude the legacy `retired` value that older clients send. */
export type AgentRunApprovalRecoveryOutcome =
  | 'restored'
  | 'superseded'
  | 'not_found'
  /** Redrawn, then the chat was discarded or deleted during the late-frame wait; excluded from restore rate. */
  | 'abandoned'
export interface AgentRunApprovalRecoveryOutcomeMetadata extends Record<
  string,
  unknown
> {
  ask_id: string
  turn_id: string
  cause: AgentRunApprovalRecoveryCause
  outcome: AgentRunApprovalRecoveryOutcome
}
/**
 * Recovery deliberately left an ask alone, so it never counts as an attempt.
 * Retired counts must add the legacy `retired` recovery outcome from older clients.
 */
export interface AgentRunApprovalRecoverySkippedMetadata extends Record<
  string,
  unknown
> {
  ask_id: string
  turn_id: string
  cause: AgentRunApprovalRecoveryCause
  reason: 'retired'
}
export interface AgentRunModeChangedMetadata extends Record<string, unknown> {
  from: AgentRunMode['mode']
  to: AgentRunMode['mode']
}
export type AgentThreadStartSource =
  | 'new_chat_button'
  | 'first_open'
  /** The user picked the chat from the chat history list. */
  | 'history_select'
  /** The panel followed a workflow tab switch and opened that workflow's chat. */
  | 'workflow_tab_follow'
  | 'history_delete'
export interface AgentThreadStartedMetadata extends Record<string, unknown> {
  source: AgentThreadStartSource
}

export type AgentErrorClass =
  | 'request_failed'
  | 'malformed_stream_event'
  | 'cancel_failed'
  | 'history_load_failed'
  | 'ask_answer_failed'
  | 'thread_list_load_failed'
  | 'workflow_open_failed'
  | 'workflow_sync_failed'
  | 'chat_open_failed'

/** Why following a workflow tab ended on the "Couldn't open the chat" screen. */
export type AgentChatOpenFailureReason =
  | 'workflow_lookup_failed'
  | 'chat_load_failed'
  | 'history_incomplete'
  | 'chat_unconfirmed'

/** Why an agent workflow sync failed; codes outside this set are `other`. */
export type AgentWorkflowSyncErrorCode =
  | 'schema_version_mismatch'
  | 'catalog_mismatch'
  | 'unsupported'
  | 'stale_client_schema'
  | 'stale_host_schema'
  | 'retry_exhausted'
  | 'timeout'
  | 'other'

export type AgentSyncRefusalCode =
  | 'unauthorized'
  | 'not_found'
  | 'doc_not_found'
  | 'retry'
  | 'resubscribe'
  | 'unavailable'
  | 'overloaded'
  | 'error'
  | 'conflict'
  | 'forbidden'
  | 'too_many'
  | 'too_large'
  | 'engine_mismatch'
  | 'invalid_frame'
  | 'none'
  | 'other'

export type AgentRequestPath =
  | '/agent/threads'
  | '/agent/threads/{threadId}/messages'
  | '/agent/threads/{threadId}/messages/{messageId}/cancel'
  | '/agent/threads/{threadId}/asks/{askId}/answer'
  | '/agent/run-mode'
  | '/workflows'
  | '/upload/image'
  | '/other'

export type AgentRequestErrorName =
  | 'AgentApiError'
  | 'AgentResponseUnreadableError'
  | 'ZodError'
  | 'TimeoutError'
  | 'AbortError'
  | 'TypeError'
  | 'AuthStoreError'
  | 'other'

export interface AgentErrorMetadata extends Record<string, unknown> {
  error_class: AgentErrorClass
  failure_stage: 'pre_acceptance' | 'post_acceptance'
  retryable: boolean
  turn_accepted: boolean
  /** `none` is a failure the user was never shown. */
  ui_treatment: 'inline_notice' | 'error_overlay' | 'toast' | 'none'
  /**
   * FE-3200: which request failed, how, and with what status.
   *
   * Absent on the failure classes that are not a single REST request — a
   * malformed stream event has no status, and a stage that pre-dates this
   * carrier emits nothing rather than a placeholder, so an absent value in
   * the data means "not instrumented here", never "no status".
   *
   * `request_path` is a route template from a closed set and `request_error`
   * an error identity from a closed set, both defined in
   * `services/agent/agentRequestFailure.ts`. Neither can carry a thread id,
   * a workflow id, a message, or a user.
   */
  request_path?: AgentRequestPath
  request_status?: number
  request_error?: AgentRequestErrorName
  /** Only on a failed send: whether the send's own 60s deadline fired. */
  request_timed_out?: boolean
  /** Only on a failed send: whole seconds from POST start to the failure. */
  request_elapsed_s?: number
  /** Only on `workflow_sync_failed`: the closed-set reason sync stopped. */
  sync_error_code?: AgentWorkflowSyncErrorCode
  /** Only on a `retry_exhausted`/`timeout` `workflow_sync_failed`: the last refusal code seen. */
  sync_refusal_code?: AgentSyncRefusalCode
  /** Only on a `catalog_mismatch` `workflow_sync_failed`: catalog-known classes, at most 8. */
  refused_classes?: string[]
  /** Only on a `catalog_mismatch` `workflow_sync_failed`: uncapped problem count. */
  refused_total?: number
  /** Only on `chat_open_failed`: the closed-set reason the chat did not open. */
  chat_open_failure_reason?: AgentChatOpenFailureReason
}

/**
 * Widget (input/parameter) favorite toggle tracking metadata.
 * Used to measure discoverability of the right side panel favoriting feature.
 */
export interface WidgetFavoriteToggledMetadata {
  node_type: string
  widget_name: string
  widget_type: string
  is_favorited: boolean
  source: 'right_side_panel'
}

/** PostHog variant keys of `$feature/prompt-editor-surface`. */
export type PromptEditorSurfaceVariant = 'control' | 'panel'
interface PromptEditorExperimentMetadata {
  '$feature/prompt-editor-surface': PromptEditorSurfaceVariant
}
export interface PromptEditorExposureMetadata
  extends Record<string, unknown>, PromptEditorExperimentMetadata {
  variant: PromptEditorSurfaceVariant
}
/** An expanded text widget editor; `focus_view` is the full-screen dialog opened from the prompt panel. */
export interface PromptEditorOpenedMetadata
  extends Record<string, unknown>, Partial<PromptEditorExperimentMetadata> {
  surface: 'dialog' | 'panel'
  trigger: 'expand_button' | 'focus_view'
}
export interface PromptEditorClosedMetadata extends PromptEditorOpenedMetadata {
  end_reason: 'close' | 'pagehide'
  duration_ms: number
  input_count: number
  node_switch_count: number
}

/**
 * Fired once per duplicate link dropped during workflow load, when the loser
 * has a *different origin* from the survivor — i.e. a connection the file
 * recorded is silently discarded, not merely a redundant same-origin copy.
 * Cloud cannot see the accompanying `console.warn`, so this is the only
 * signal that a load lost a link. The survivor follows an authoritative
 * serialized reference: `input.link` for node inputs, `linkIds` priority
 * order for subgraph boundaries, and document order otherwise. `target`
 * names the contested input slot.
 */
export interface LinkDedupDropMetadata {
  droppedLinkId: number
  survivorLinkId: number
  target: string
}

/**
 * Fired once per node when its `widgets_values_named` restore path
 * disagrees with what the legacy positional `widgets_values` restore
 * would have produced. Diagnostic only — never reflects an actual
 * mis-restored widget value, since the legacy side is a shadow
 * computation that's never applied when the flag is on.
 */
export interface NamedValuesShadowDiffMismatchMetadata {
  node_type: string
  pack_id?: string
  mismatch_widget_count: number
  checked_widget_count: number
  had_named_field: boolean
  has_on_serialize_hook: boolean
  has_on_configure_hook: boolean
}

/**
 * Fired once per workflow load (sampled), aggregating the shadow-diff
 * results across every node checked during that load.
 */
export interface NamedValuesShadowDiffSummaryMetadata {
  total_nodes_checked: number
  nodes_with_mismatch: number
  distinct_node_types: string[]
  distinct_pack_ids: string[]
}

export type VersionUpdateSurface =
  | 'red_dot'
  | 'whats_new_popup'
  | 'release_toast'

export type VersionUpdateSurfaceAction =
  | 'changelog_opened'
  | 'skipped'
  | 'whats_new_seen'
  | 'update_clicked'

/**
 * Version-update surface shown metadata
 */
export interface VersionUpdateSurfaceShownMetadata {
  surface: VersionUpdateSurface
  release_version: string
  current_version: string
  attention: 'low' | 'medium' | 'high'
}

/**
 * Version-update surface resolved metadata
 */
export interface VersionUpdateSurfaceResolvedMetadata {
  surface: VersionUpdateSurface
  release_version: string
  action: VersionUpdateSurfaceAction
}

/**
 * One pushed-message lifecycle step after eligibility (shown or an ending).
 */
export interface MessageLifecycleRecordedMetadata {
  message_id: string
  message_version: number
  kind:
    | 'shown'
    | 'collision'
    | 'deferred'
    | 'suppressed'
    | 'dismissed'
    | 'actioned'
    | 'completed'
    | 'expired'
    | 'displaced'
  attempt_id: string
  reason?: string
}

/**
 * Help center opened metadata
 */
export interface HelpCenterOpenedMetadata {
  source: 'menu' | 'topbar' | 'sidebar'
}

/**
 * Help resource clicked metadata
 */
export interface HelpResourceClickedMetadata {
  resource_type:
    | 'docs'
    | 'discord'
    | 'github'
    | 'help_feedback'
    | 'manager'
    | 'release_notes'
    | 'status'
    | 'agent'
  is_external: boolean
  source:
    | 'menu'
    | 'help_center'
    | 'error_dialog'
    | 'credits_panel'
    | 'subscription'
}

/**
 * Help center closed metadata
 */
export interface HelpCenterClosedMetadata {
  time_spent_seconds: number
}

/**
 * Workflow created metadata
 */
export interface WorkflowCreatedMetadata {
  workflow_type: 'blank' | 'default'
  previous_workflow_had_nodes: boolean
}

/**
 * Page view metadata for route tracking
 */
export interface PageViewMetadata {
  path?: string
  referrer?: string
  title?: string
  [key: string]: unknown
}

export interface CheckoutAttributionMetadata {
  ga_client_id?: string
  ga_session_id?: string
  ga_session_number?: string
  im_ref?: string
  rewardful_referral?: string
  utm_source?: string
  utm_medium?: string
  utm_campaign?: string
  utm_term?: string
  utm_content?: string
  gclid?: string
  gbraid?: string
  wbraid?: string
}

export interface SubscriptionMetadata extends Partial<WorkspaceTelemetryContext> {
  current_tier?: string
  reason?: PaymentIntentSource
  /** Server `error.type` when a refused run opened the paywall. */
  refusal_type?: string
}

export interface AddCreditsClickMetadata {
  source:
    | 'credits_panel'
    | 'avatar_menu'
    | 'settings_billing_panel'
    | 'deep_link'
    | 'agent_paywall'
}

export type AgentPaywallReason =
  | 'no_funds'
  | 'subscription_inactive'
  | 'member_cannot_pay'
  | 'sales_managed'
  | 'unknown'

/**
 * Which moment put the paywall in front of the user. The two are not
 * interchangeable and collapsing them made the funnel unreadable:
 *
 * - `refused_send` is reactive — a turn POST came back 402/`no_funds`, so the
 *   user had to compose and send a message to discover they could not.
 * - `credits_exhausted` is standing — the client already knows the workspace
 *   has no funds and says so beside the composer, without a refusal first.
 *
 * Reported because `app:agent_paywall_shown` alone cannot tell a rise in
 * impressions caused by the standing surface from one caused by more users
 * being refused. Without the split, "the paywall is showing more" is
 * ambiguous between the fix working and the product getting worse.
 */
export type AgentPaywallSurface =
  | 'refused_send'
  | 'credits_exhausted'
  | 'low_allowance'

export interface AgentPaywallShownMetadata {
  reason: AgentPaywallReason
  surface: AgentPaywallSurface
}

export type AgentPaywallCta = 'subscribe' | 'add_credits' | 'upgrade'

export interface AgentPaywallCtaMetadata {
  cta: AgentPaywallCta
  /** The surface whose impression this click follows. */
  surface: AgentPaywallSurface
}

export interface SubscriptionCancellationMetadata {
  current_tier?: string
  cycle?: BillingCycle
  /**
   * `manage_subscription_button` opens the external billing portal, where
   * cancellation is one of the few possible actions but not the only one —
   * treat it as probable, not certain, cancel intent.
   */
  source?: 'cancel_plan_menu' | 'manage_subscription_button'
  /** ISO date the subscription runs until if the cancel goes through. */
  end_date?: string
  /** Present only on the `failed` stage. */
  error_message?: string
}

export interface ResubscribeClickMetadata {
  source: ResubscribeSource
  /** Why the pricing dialog was opened, when the click came from one. */
  payment_intent_source?: PaymentIntentSource
}

/** Where a paused or past-due subscription offers the owner a way to pay. */
export type PaymentRecoverySurface =
  | 'paused_dialog'
  | 'status_banner'
  | 'billing_tab_banner'
  | 'credit_banner'
  | 'pricing_notice'
  | 'plan_change_dialog'
  | 'credits_flyout'
  | 'workspace_popover'
  | 'credits_tile'

export interface PaymentRecoveryShownMetadata {
  surface: PaymentRecoverySurface
  workspace_id: string | null
  /** The served `can_manage_billing` fact when the surface was shown. */
  can_manage_billing: boolean
  renewal_invoice_available: boolean | null
}

export interface BillingAddressCorrectionMetadata {
  workspace_id: string
}

/** Why the Edit billing profile session did not open: 403, 409, 5xx or network, or any other response. */
export type BillingAddressSessionFailure =
  | 'forbidden'
  | 'conflict'
  | 'server_error'
  | 'unexpected_response'

export interface BillingAddressSessionFailedMetadata {
  workspace_id: string
  reason: BillingAddressSessionFailure
}

/** The served address status read on return from Stripe; `unconfirmed` also covers a failed read. */
export type BillingAddressReturnStatus =
  | 'verified'
  | 'correction_required'
  | 'not_required'
  | 'unconfirmed'

export interface BillingAddressReturnedMetadata {
  workspace_id: string
  status: BillingAddressReturnStatus
}

/** The served tax exemption certificate review state. */
export type TaxExemptionTelemetryStatus =
  | 'none'
  | 'under_review'
  | 'needs_changes'
  | 'declined'
  | 'approved'
  | 'expired'

export interface TaxExemptionStatusMetadata {
  workspace_id: string
  status: TaxExemptionTelemetryStatus
}

export interface TaxExemptionSubmittedMetadata {
  workspace_id: string
}

/** Why a certificate upload did not submit, by the HTTP status the server answered: 400, 403, 409, 413, 415, 422, 5xx or network, or anything else. */
export type TaxExemptionUploadFailure =
  | 'malformed_request'
  | 'forbidden'
  | 'already_under_review'
  | 'too_large'
  | 'wrong_type'
  | 'invalid_pdf'
  | 'server_error'
  | 'unexpected_response'

export interface TaxExemptionUploadFailedMetadata {
  workspace_id: string
  reason: TaxExemptionUploadFailure
}

export interface PaymentRecoveryClickedMetadata {
  surface: PaymentRecoverySurface
  workspace_id: string | null
  action: 'update_payment' | 'pay_invoice'
}

/** The reason billing served for an auto top-up it skipped without charging. */
export type AutoTopUpSkipReason = 'monthly_limit' | 'billing_address_missing'

export interface AutoTopUpSkipShownMetadata {
  reason: AutoTopUpSkipReason
}

export interface AutoTopUpSkipRecoveryClickedMetadata {
  reason: AutoTopUpSkipReason
  action: 'change_monthly_limit' | 'update_billing_address'
}

export interface BeginCheckoutMetadata
  extends Record<string, unknown>, CheckoutAttributionMetadata {
  user_id: string
  tier: SubscriptionCheckoutTier
  cycle: BillingCycle
  checkout_type: SubscriptionCheckoutType
  checkout_attempt_id?: string
  billing_op_id?: string
  previous_tier?: TierKey
  payment_intent_source?: PaymentIntentSource
}

interface EcommerceItemMetadata {
  item_name: string
  item_category: string
  item_variant?: string
  price: number
  quantity: number
}

interface EcommerceMetadata {
  currency: string
  value: number
  items: EcommerceItemMetadata[]
}

export interface SubscriptionSuccessMetadata extends Record<string, unknown> {
  user_id?: string
  checkout_attempt_id?: string
  tier?: SubscriptionCheckoutTier
  cycle?: BillingCycle
  checkout_type?: SubscriptionCheckoutType
  previous_tier?: TierKey
  payment_intent_source?: PaymentIntentSource
  /** Present when the success is reported off the workspace billing-op poller. */
  billing_op_id?: string
  value?: number
  currency?: string
  ecommerce?: EcommerceMetadata
  /**
   * Set when the underlying checkout attempt was initiated from the resubscribe
   * flow, so the pending-checkout recovery in `useSubscription.ts` can emit the
   * canonical `billing.resubscribe.succeeded` terminal instead of leaving the
   * legacy rail's `started`/`pending` resubscribe event unclosed forever.
   */
  operation?: 'resubscribe'
  /** The click-time source, carried through so the terminal event can report it. */
  resubscribe_source?: ResubscribeClickMetadata['source']
  recovery_outcome?: 'late_success'
}

export interface WorkspaceInviteMetadata extends Record<string, unknown> {
  source: 'post_upgrade_success' | 'settings_members'
  count: number
}

export interface WorkspaceInviteFailedMetadata extends Record<string, unknown> {
  source: WorkspaceInviteMetadata['source']
  attempted_count: number
  failed_count: number
}

export interface FetchTimeoutMetadata {
  route: string
  method: string
  timeout_ms: number
}

/** How a request that got a retryable status (429/502/503/504) ended. */
export type FetchStatusRetryOutcome =
  | 'recovered'
  | 'exhausted'
  | 'retry_after_too_long'
  | 'timeout_budget'
  | 'failed'

/** One request that hit a retryable status in the shared status retry. */
export interface FetchStatusRetryMetadata {
  transport: 'fetch' | 'axios'
  method: string
  host: string
  /** Route group only, as in `app:fetch_timeout`, e.g. `/billing/:resource`. */
  route: string
  /** Requests sent, including the first. */
  attempts: number
  /** The last status the request got, if any. */
  final_status?: number
  outcome: FetchStatusRetryOutcome
}

/**
 * A job whose execution frames this tab could not place in any workflow: no
 * tab instance or session path mapping, and no `workflow_id` stamp. Sent once
 * per job per page load, so a rising count means the backend stopped stamping.
 */
export interface UnroutableJobFrameMetadata {
  /** Whether the job already existed when this page loaded. */
  predates_load: boolean
}

/**
 * Telemetry provider interface for individual providers.
 * All methods are optional - providers only implement what they need.
 */
export interface TelemetryProvider {
  trackFeatureFlagEvaluation?(key: string, value: unknown): void

  // Authentication flow events
  trackSignupOpened?(): void
  trackAuth?(metadata: AuthMetadata): void
  trackAuthFailed?(metadata: AuthErrorMetadata): void
  trackUnifiedAuthRetry?(metadata: UnifiedAuthRetryMetadata): void
  trackUnifiedAuthRefresh?(metadata: UnifiedAuthRefreshMetadata): void
  trackWebSessionEvent?(event: WebSessionTelemetryEvent): void
  trackSsoEvent?(event: SsoTelemetryEvent): void
  trackImageLoadFailed?(metadata: ImageLoadFailureMetadata): void
  trackAgentReplyMediaLoadFailed?(
    metadata: AgentReplyMediaLoadFailureMetadata,
  ): void
  trackEmbeddedWorkflowLift?(metadata: EmbeddedWorkflowLiftMetadata): void
  trackAssetDownload?(metadata: AssetDownloadMetadata): void
  trackUserLoggedIn?(): void
  trackCatalogTemplatesSessionStarted?(): void
  trackCatalogTemplatesRecovered?(): void
  trackBootstrapComplete?(metadata: BootstrapCompleteMetadata): void

  // Subscription flow events
  trackSubscription?(
    event: 'modal_opened' | 'subscribe_clicked',
    metadata?: SubscriptionMetadata,
  ): void
  trackBeginCheckout?(metadata: BeginCheckoutMetadata): void
  trackMonthlySubscriptionSucceeded?(
    metadata?: SubscriptionSuccessMetadata,
  ): void
  trackMonthlySubscriptionCancelled?(): void
  trackSubscriptionCancellation?(
    event: 'flow_opened' | 'confirmed' | 'abandoned' | 'failed',
    metadata?: SubscriptionCancellationMetadata,
  ): void
  trackResubscribeClicked?(metadata: ResubscribeClickMetadata): void
  trackPaymentRecoveryShown?(metadata: PaymentRecoveryShownMetadata): void
  trackPaymentRecoveryClicked?(metadata: PaymentRecoveryClickedMetadata): void
  trackBillingAddressCorrectionShown?(
    metadata: BillingAddressCorrectionMetadata,
  ): void
  trackBillingAddressCorrectionClicked?(
    metadata: BillingAddressCorrectionMetadata,
  ): void
  trackBillingAddressCorrectionSessionFailed?(
    metadata: BillingAddressSessionFailedMetadata,
  ): void
  trackBillingAddressCorrectionReturned?(
    metadata: BillingAddressReturnedMetadata,
  ): void
  trackTaxExemptionViewed?(metadata: TaxExemptionStatusMetadata): void
  trackTaxExemptionUploadOpened?(metadata: TaxExemptionStatusMetadata): void
  trackTaxExemptionSubmitted?(metadata: TaxExemptionSubmittedMetadata): void
  trackTaxExemptionUploadFailed?(
    metadata: TaxExemptionUploadFailedMetadata,
  ): void
  trackAutoTopUpSkipShown?(metadata: AutoTopUpSkipShownMetadata): void
  trackAutoTopUpSkipRecoveryClicked?(
    metadata: AutoTopUpSkipRecoveryClickedMetadata,
  ): void
  trackAddApiCreditButtonClicked?(metadata?: AddCreditsClickMetadata): void
  trackApiCreditTopupButtonPurchaseClicked?(amount: number): void
  trackApiCreditTopupSucceeded?(): void
  trackWorkspaceInviteSent?(metadata: WorkspaceInviteMetadata): void
  trackWorkspaceInviteFailed?(metadata: WorkspaceInviteFailedMetadata): void
  trackRunButton?(properties: RunButtonProperties): void

  trackBillingEvent?(event: BillingTelemetryEvent): void

  setWorkspaceContext?(context: WorkspaceTelemetryContext | undefined): void
  trackWorkspaceScopeMismatch?(metadata: WorkspaceScopeMismatchMetadata): void

  /** Emit a checkout-journey lifecycle event to this provider. */
  trackCheckoutJourneyEvent?(event: CheckoutJourneyTelemetryEvent): void

  trackAgentPaywallShown?(metadata: AgentPaywallShownMetadata): void
  trackAgentPaywallCtaClicked?(metadata: AgentPaywallCtaMetadata): void
  trackAgentCreditTransitionNotice?(
    metadata: AgentCreditTransitionNoticeMetadata,
  ): void

  // Survey flow events
  trackSurvey?(stage: 'opened' | 'submitted', responses?: SurveyResponses): void
  trackInAppSurvey?(stage: InAppSurveyStage, event: InAppSurveyEvent): void

  // Onboarding coachmark tour events
  trackOnboardingTour?(
    stage: OnboardingTourStepStage,
    metadata: OnboardingTourStepMetadata,
  ): void
  trackOnboardingTour?(
    stage: OnboardingTourNudgeStage,
    metadata: OnboardingTourNudgeMetadata,
  ): void

  // Email verification events
  trackEmailVerification?(stage: 'opened' | 'requested' | 'completed'): void

  // Template workflow events
  trackTemplate?(metadata: TemplateMetadata): void
  trackTemplateLibraryOpened?(metadata: TemplateLibraryMetadata): void
  trackTemplateLibraryClosed?(metadata: TemplateLibraryClosedMetadata): void

  // Workflow management events
  trackWorkflowImported?(metadata: WorkflowImportMetadata): void
  trackWorkflowOpened?(metadata: WorkflowImportMetadata): void
  trackWorkflowLinkOpened?(metadata: WorkflowLinkOpenedMetadata): void
  trackWorkflowSaved?(metadata: WorkflowSavedMetadata): void
  trackDefaultViewSet?(metadata: DefaultViewSetMetadata): void
  trackEnterLinear?(metadata: EnterLinearMetadata): void
  trackShareFlow?(metadata: ShareFlowMetadata): void
  trackShareLinkOpened?(metadata: ShareLinkOpenedMetadata): void

  // Page visibility events
  trackPageVisibilityChanged?(metadata: PageVisibilityMetadata): void

  // Tab tracking events
  trackTabCount?(metadata: TabCountMetadata): void

  // Shell layout snapshot events
  trackShellLayout?(metadata: ShellLayoutMetadata): void

  // Node search analytics events
  trackNodeSearch?(metadata: NodeSearchMetadata): void
  trackNodeSearchResultSelected?(metadata: NodeSearchResultMetadata): void

  // Search query analytics
  trackSearchQuery?(metadata: SearchQueryMetadata): void

  // Node-added-to-canvas analytics
  trackNodeAdded?(metadata: NodeAddedMetadata): void

  // Template filter tracking events
  trackTemplateFilterChanged?(metadata: TemplateFilterMetadata): void

  trackVersionUpdateSurfaceShown?(
    metadata: VersionUpdateSurfaceShownMetadata,
  ): void
  trackVersionUpdateSurfaceResolved?(
    metadata: VersionUpdateSurfaceResolvedMetadata,
  ): void
  trackMessageLifecycleRecorded?(
    metadata: MessageLifecycleRecordedMetadata,
  ): void

  // Help center events
  trackHelpCenterOpened?(metadata: HelpCenterOpenedMetadata): void
  trackHelpResourceClicked?(metadata: HelpResourceClickedMetadata): void
  trackHelpCenterClosed?(metadata: HelpCenterClosedMetadata): void

  // Workflow creation events
  trackWorkflowCreated?(metadata: WorkflowCreatedMetadata): void

  // Workflow execution events
  trackWorkflowExecution?(): void
  trackExecutionOutcome?(metadata: ExecutionOutcomeMetadata): void
  trackRunImageOutput?(metadata: RunImageOutputMetadata): void
  trackExecutionError?(metadata: ExecutionErrorMetadata): void
  trackExecutionSuccess?(metadata: ExecutionSuccessMetadata): void
  trackSharedWorkflowRun?(metadata: SharedWorkflowRunMetadata): void

  // Settings events
  trackSettingChanged?(metadata: SettingChangedMetadata): void

  // Generic UI button click events
  trackUiButtonClicked?(metadata: UiButtonClickMetadata): void

  trackRunOnCloudEvent?(event: RunOnCloudTelemetryEvent): void

  trackLocalMcpEvent?(event: LocalMcpTelemetryEvent): void

  trackCustomDeploymentEvent?(event: CustomDeploymentTelemetryEvent): void

  trackProjectsEvent?(event: ProjectsTelemetryEvent): void

  trackLineageEvent?(event: LineageTelemetryEvent): void

  // In-App Agent message rating (PM-98)
  trackAgentMessageFeedback?(metadata: AgentMessageFeedbackMetadata): void
  trackAgentCompareShown?(metadata: AgentCompareMetadata): void
  trackAgentCompareDragged?(metadata: AgentCompareMetadata): void
  trackAgentCompareInspected?(metadata: AgentCompareInspectedMetadata): void
  trackAgentPanelOpened?(metadata: AgentPanelOpenedMetadata): void
  trackNewTabScreenShown?(metadata: NewTabScreenShownMetadata): void
  trackNewTabAction?(metadata: NewTabActionMetadata): void
  trackAgentPanelClosed?(metadata: AgentPanelClosedMetadata): void
  trackAgentPanelRenderStalled?(metadata: AgentPanelRenderStalledMetadata): void
  trackAgentEntryButtonClicked?(metadata: AgentEntryButtonClickedMetadata): void
  trackAgentCloseButtonClicked?(): void
  trackAgentConsentShown?(metadata: AgentConsentShownMetadata): void
  trackAgentConsentResolved?(metadata: AgentConsentResolvedMetadata): void
  trackAgentOnboardingShown?(): void
  trackAgentOnboardingStep?(metadata: AgentOnboardingStepMetadata): void
  trackAgentMessageSent?(metadata: AgentMessageSentMetadata): void
  trackProactiveGreetingEnrolled?(
    metadata: ProactiveGreetingEnrolledMetadata,
    signal?: AbortSignal,
  ): boolean | Promise<boolean>
  trackAgentStarterPromptClicked?(
    metadata: AgentStarterPromptClickedMetadata,
  ): void
  trackAgentStarterPromptPersonalization?(
    metadata: AgentStarterPromptPersonalizationMetadata
  ): void
  trackAgentFreeUseNotice?(metadata: AgentFreeUseNoticeMetadata): void
  trackAgentFreeUseExposure?(metadata: AgentFreeUseExposureMetadata): void
  trackAgentCreditUsageExposure?(
    metadata: AgentCreditUsageExposureMetadata,
  ): void
  trackAgentNodeTagged?(metadata: AgentNodeTaggedMetadata): void
  trackAgentSkillSelected?(metadata: AgentSkillSelectedMetadata): void
  trackAgentSkillSaved?(metadata: AgentSkillSavedMetadata): void
  trackAgentAttachButtonClicked?(
    metadata: AgentAttachButtonClickedMetadata,
  ): void
  trackAgentWorkflowApplied?(metadata: AgentWorkflowAppliedMetadata): void
  trackAgentGraphProjection?(metadata: AgentGraphProjectionMetadata): void
  trackAgentError?(metadata: AgentErrorMetadata): void
  trackAgentStopClicked?(metadata: AgentStopClickedMetadata): void
  trackAgentWorkflowBound?(metadata: AgentWorkflowBoundMetadata): void
  trackAgentTargetUnavailable?(metadata: AgentTargetUnavailableMetadata): void
  trackAgentRunApprovalShown?(metadata: AgentRunApprovalShownMetadata): void
  trackAgentRunCostEstimateShown?(
    metadata: AgentRunCostEstimateShownMetadata,
  ): void
  trackAgentRunApprovalResolved?(
    metadata: AgentRunApprovalResolvedMetadata,
  ): void
  trackAgentRunApprovalAnswerFailed?(
    metadata: AgentRunApprovalAnswerFailedMetadata,
  ): void
  trackAgentRunApprovalRecoveryAttempted?(
    metadata: AgentRunApprovalRecoveryAttemptedMetadata,
  ): void
  trackAgentRunApprovalRecoveryOutcome?(
    metadata: AgentRunApprovalRecoveryOutcomeMetadata,
  ): void
  trackAgentRunApprovalRecoverySkipped?(
    metadata: AgentRunApprovalRecoverySkippedMetadata,
  ): void
  trackAgentRunModeChanged?(metadata: AgentRunModeChangedMetadata): void
  trackAgentThreadStarted?(metadata: AgentThreadStartedMetadata): void
  trackAgentConsentNotOffered?(metadata: AgentConsentNotOfferedMetadata): void
  trackAgentConsentOfferExited?(metadata: AgentConsentOfferExitedMetadata): void
  trackAgentOnboardingNotShown?(metadata: AgentOnboardingNotShownMetadata): void
  trackAgentSendGated?(metadata: AgentSendGatedMetadata): void

  trackFirstRunScreenDismissed?(metadata: FirstRunScreenDismissedMetadata): void

  // Right side panel widget favorite events
  trackWidgetFavoriteToggled?(metadata: WidgetFavoriteToggledMetadata): void

  trackPromptEditorExposure?(metadata: PromptEditorExposureMetadata): void
  trackPromptEditorOpened?(metadata: PromptEditorOpenedMetadata): void
  trackPromptEditorClosed?(metadata: PromptEditorClosedMetadata): void

  // Named values shadow-diff diagnostics
  trackNamedValuesShadowDiffMismatch?(
    metadata: NamedValuesShadowDiffMismatchMetadata,
  ): void
  trackNamedValuesShadowDiffSummary?(
    metadata: NamedValuesShadowDiffSummaryMetadata,
  ): void

  // Link deduplication diagnostics
  trackLinkDedupDrop?(metadata: LinkDedupDropMetadata): void

  // Page view tracking
  trackPageView?(pageName: string, properties?: PageViewMetadata): void

  // Network error events
  trackFetchTimeout?(metadata: FetchTimeoutMetadata): void
  trackFetchStatusRetry?(metadata: FetchStatusRetryMetadata): void
  trackUnroutableJobFrame?(metadata: UnroutableJobFrameMetadata): void
}

/**
 * Telemetry dispatcher interface returned by useTelemetry().
 * All methods are required - the registry implements all methods and dispatches
 * to registered providers using optional chaining.
 */
export type TelemetryDispatcher = Omit<
  Required<TelemetryProvider>,
  'trackProactiveGreetingEnrolled'
> & {
  trackProactiveGreetingEnrolled(
    metadata: ProactiveGreetingEnrolledMetadata,
    signal?: AbortSignal,
  ): Promise<boolean>
}

/**
 * Telemetry event constants
 *
 * Event naming conventions:
 * - 'app:' prefix: UI/user interaction events
 * - No prefix: Backend/system events (execution lifecycle)
 */
export const TelemetryEvents = {
  // Authentication Flow
  USER_SIGN_UP_OPENED: AUTH_TELEMETRY_EVENT.signUpOpened,
  USER_AUTH_COMPLETED: AUTH_TELEMETRY_EVENT.authCompleted,
  USER_AUTH_FAILED: AUTH_TELEMETRY_EVENT.authFailed,
  USER_LOGGED_IN: 'app:user_logged_in',
  CATALOG_TEMPLATES_SESSION_STARTED: 'app:catalog_templates_session_started',
  CATALOG_TEMPLATES_RECOVERED: 'app:catalog_templates_recovered',
  UNIFIED_AUTH_RETRY_SUCCEEDED: 'auth.unified.request_retry.succeeded',
  UNIFIED_AUTH_RETRY_FAILED: 'auth.unified.request_retry.failed',
  UNIFIED_AUTH_REFRESH_SUCCEEDED: SESSION_TELEMETRY_EVENT.refreshSucceeded,
  UNIFIED_AUTH_REFRESH_FAILED: SESSION_TELEMETRY_EVENT.refreshFailed,
  SSO_REQUIRED_SHOWN: SSO_TELEMETRY_EVENT.requiredShown,
  SSO_CONTINUE_CLICKED: SSO_TELEMETRY_EVENT.continueClicked,
  SSO_SIGN_IN_FAILED: SSO_TELEMETRY_EVENT.signInFailed,
  SSO_SIGN_IN_COMPLETED: SSO_TELEMETRY_EVENT.signInCompleted,
  SSO_WORKSPACE_LANDED: SSO_TELEMETRY_EVENT.workspaceLanded,
  IMAGE_LOAD_FAILED: 'app:image_load_failed',
  WORKFLOW_RUN_IMAGE_OUTPUT_STARTED: 'app:workflow_run_image_output_started',
  WORKFLOW_RUN_IMAGE_OUTPUT_RESOLVED: 'app:workflow_run_image_output_resolved',
  AGENT_REPLY_MEDIA_LOAD_FAILED: 'agent:reply_media_load_failed',
  AGENT_EMBEDDED_WORKFLOW_LIFT_ATTEMPTED:
    'agent:embedded_workflow_lift_attempted',
  ASSET_DOWNLOAD_COMPLETED: 'app:asset_download_completed',
  ASSET_DOWNLOAD_FAILED: 'app:asset_download_failed',
  BOOTSTRAP_COMPLETE: 'app:bootstrap_complete',
  THEME_LOADED: 'app:theme_loaded',

  // Subscription Flow
  RUN_BUTTON_CLICKED: 'app:run_button_click',
  SUBSCRIPTION_REQUIRED_MODAL_OPENED: 'app:subscription_required_modal_opened',
  SUBSCRIBE_NOW_BUTTON_CLICKED: 'app:subscribe_now_button_clicked',
  MONTHLY_SUBSCRIPTION_SUCCEEDED: 'app:monthly_subscription_succeeded',
  MONTHLY_SUBSCRIPTION_CANCELLED: 'app:monthly_subscription_cancelled',
  SUBSCRIPTION_CANCEL_FLOW_OPENED: 'app:subscription_cancel_flow_opened',
  SUBSCRIPTION_CANCEL_CONFIRMED: 'app:subscription_cancel_confirmed',
  SUBSCRIPTION_CANCEL_ABANDONED: 'app:subscription_cancel_abandoned',
  SUBSCRIPTION_CANCEL_FAILED: 'app:subscription_cancel_failed',
  RESUBSCRIBE_BUTTON_CLICKED: 'app:resubscribe_button_clicked',
  ADD_API_CREDIT_BUTTON_CLICKED: 'app:add_api_credit_button_clicked',
  API_CREDIT_TOPUP_BUTTON_PURCHASE_CLICKED:
    'app:api_credit_topup_button_purchase_clicked',
  API_CREDIT_TOPUP_SUCCEEDED: 'app:api_credit_topup_succeeded',
  WORKSPACE_INVITE_SENT: 'app:workspace_invite_sent',
  WORKSPACE_INVITE_FAILED: 'app:workspace_invite_failed',
  BEGIN_CHECKOUT: 'begin_checkout',

  AGENT_PAYWALL_SHOWN: 'app:agent_paywall_shown',
  AGENT_PAYWALL_CTA_CLICKED: 'app:agent_paywall_cta_clicked',

  PAYMENT_RECOVERY_SHOWN: 'billing:payment_recovery_shown',
  PAYMENT_RECOVERY_CLICKED: 'billing:payment_recovery_clicked',
  BILLING_ADDRESS_CORRECTION_SHOWN: 'billing:address_correction_shown',
  BILLING_ADDRESS_CORRECTION_CLICKED: 'billing:address_correction_clicked',
  BILLING_ADDRESS_CORRECTION_SESSION_FAILED:
    'billing:address_correction_session_failed',
  BILLING_ADDRESS_CORRECTION_RETURNED: 'billing:address_correction_returned',
  TAX_EXEMPTION_VIEWED: 'billing:tax_exemption_viewed',
  TAX_EXEMPTION_UPLOAD_OPENED: 'billing:tax_exemption_upload_opened',
  TAX_EXEMPTION_SUBMITTED: 'billing:tax_exemption_submitted',
  TAX_EXEMPTION_UPLOAD_FAILED: 'billing:tax_exemption_upload_failed',
  AUTO_TOP_UP_SKIP_SHOWN: 'billing:auto_top_up_skip_shown',
  AUTO_TOP_UP_SKIP_RECOVERY_CLICKED:
    'billing:auto_top_up_skip_recovery_clicked',

  // Canonical Billing Lifecycle
  ...BILLING_TELEMETRY_EVENTS,

  // Onboarding Survey
  USER_SURVEY_OPENED: 'app:user_survey_opened',
  USER_SURVEY_SUBMITTED: 'app:user_survey_submitted',

  // PostHog API surveys rendered by the app
  IN_APP_SURVEY_SHOWN: 'survey shown',
  IN_APP_SURVEY_SENT: 'survey sent',
  IN_APP_SURVEY_DISMISSED: 'survey dismissed',

  // Onboarding Coachmarks
  ONBOARDING_TOUR_NOT_STARTED: 'app:onboarding_tour_not_started',
  ONBOARDING_TOUR_STARTED: 'app:onboarding_tour_started',
  ONBOARDING_TOUR_STEP_SHOWN: 'app:onboarding_tour_step_shown',
  ONBOARDING_TOUR_COMPLETED: 'app:onboarding_tour_completed',
  ONBOARDING_TOUR_SKIPPED: 'app:onboarding_tour_skipped',
  ONBOARDING_TOUR_NUDGE_SHOWN: 'app:onboarding_tour_nudge_shown',
  ONBOARDING_TOUR_EXPLORE_TEMPLATES_CLICKED:
    'app:onboarding_tour_explore_templates_clicked',

  FIRST_RUN_SCREEN_DISMISSED: 'app:first_run_screen_dismissed',

  // Email Verification
  USER_EMAIL_VERIFY_OPENED: 'app:user_email_verify_opened',
  USER_EMAIL_VERIFY_REQUESTED: 'app:user_email_verify_requested',
  USER_EMAIL_VERIFY_COMPLETED: 'app:user_email_verify_completed',

  // Template Tracking
  TEMPLATE_WORKFLOW_OPENED: 'app:template_workflow_opened',
  TEMPLATE_LIBRARY_OPENED: 'app:template_library_opened',
  TEMPLATE_LIBRARY_CLOSED: 'app:template_library_closed',

  // Workflow Management
  WORKFLOW_IMPORTED: 'app:workflow_imported',
  WORKFLOW_OPENED: 'app:workflow_opened',
  WORKFLOW_LINK_OPENED: 'app:workflow_link_opened',
  ENTER_LINEAR_MODE: 'app:app_mode_opened',
  SHARE_FLOW: 'app:share_flow',
  SHARE_LINK_OPENED: 'app:share_link_opened',

  // Page Visibility
  PAGE_VISIBILITY_CHANGED: 'app:page_visibility_changed',

  // Tab Tracking
  TAB_COUNT_TRACKING: 'app:tab_count_tracking',

  // Shell Layout
  SHELL_LAYOUT: 'app:shell_layout',

  // Node Search Analytics
  NODE_SEARCH: 'app:node_search',
  NODE_SEARCH_RESULT_SELECTED: 'app:node_search_result_selected',
  SEARCH_QUERY: 'app:search_query',
  NODE_ADDED: 'app:node_added_to_workflow',

  // Template Filter Analytics
  TEMPLATE_FILTER_CHANGED: 'app:template_filter_changed',

  // Settings
  SETTING_CHANGED: 'app:setting_changed',

  // Help Center Analytics
  HELP_CENTER_OPENED: 'app:help_center_opened',
  HELP_RESOURCE_CLICKED: 'app:help_resource_clicked',
  HELP_CENTER_CLOSED: 'app:help_center_closed',

  // Workflow Creation
  WORKFLOW_CREATED: 'app:workflow_created',
  WORKFLOW_SAVED: 'app:workflow_saved',
  DEFAULT_VIEW_SET: 'app:default_view_set',

  // Execution Lifecycle
  EXECUTION_START: 'execution_start',
  EXECUTION_ERROR: 'execution_error',
  EXECUTION_SUCCESS: 'execution_success',
  SHARED_WORKFLOW_RUN: 'app:shared_workflow_run',
  // Generic UI Button Click
  UI_BUTTON_CLICKED: 'app:ui_button_clicked',

  // In-App Agent
  AGENT_MESSAGE_FEEDBACK: 'app:agent_message_feedback',
  AGENT_COMPARE_SHOWN: 'app:agent_compare_shown',
  AGENT_COMPARE_DRAGGED: 'app:agent_compare_dragged',
  AGENT_COMPARE_INSPECTED: 'app:agent_compare_inspected',
  AGENT_PANEL_OPENED: 'app:agent_panel_opened',
  NEW_TAB_SCREEN_SHOWN: 'app:new_tab_screen_shown',
  NEW_TAB_ACTION: 'app:new_tab_action_taken',
  AGENT_PANEL_CLOSED: 'app:agent_panel_closed',
  AGENT_PANEL_RENDER_STALLED: 'app:agent_panel_render_stalled',
  AGENT_ENTRY_BUTTON_CLICKED: 'app:agent_entry_button_clicked',
  AGENT_CLOSE_BUTTON_CLICKED: 'app:agent_close_button_clicked',
  AGENT_CONSENT_SHOWN: 'app:agent_consent_shown',
  AGENT_CONSENT_RESOLVED: 'app:agent_consent_resolved',
  AGENT_ONBOARDING_SHOWN: 'app:agent_onboarding_shown',
  AGENT_ONBOARDING_STEP: 'app:agent_onboarding_step',
  AGENT_MESSAGE_SENT: 'app:agent_message_sent',
  EXPERIMENT_EXPOSURE: '$experiment_exposure',
  AGENT_STARTER_PROMPT_CLICKED: 'app:agent_starter_prompt_clicked',
  AGENT_STARTER_PROMPT_PERSONALIZATION: 'app:agent_starter_prompt_personalized',
  AGENT_FREE_USE_NOTICE: 'app:agent_free_use_notice',
  AGENT_FREE_USE_EXPOSURE: 'app:agent_free_use_exposure',
  AGENT_CREDIT_USAGE_EXPOSURE: 'app:agent_credit_usage_exposure',
  AGENT_CREDIT_TRANSITION_NOTICE: 'app:agent_credit_transition_notice',
  AGENT_NODE_TAGGED: 'app:agent_node_tagged',
  AGENT_SKILL_SELECTED: 'app:agent_skill_selected',
  AGENT_SKILL_SAVED: 'app:agent_skill_saved',
  AGENT_ATTACH_BUTTON_CLICKED: 'app:agent_attach_button_clicked',
  AGENT_WORKFLOW_APPLIED: 'app:agent_workflow_applied',
  AGENT_GRAPH_PROJECTION: 'app:agent_graph_projection',
  AGENT_ERROR: 'app:agent_error',
  AGENT_STOP_CLICKED: 'app:agent_stop_clicked',
  AGENT_WORKFLOW_BOUND: 'app:agent_workflow_bound',
  AGENT_TARGET_UNAVAILABLE: 'app:agent_target_unavailable',
  AGENT_RUN_APPROVAL_SHOWN: 'app:agent_run_approval_shown',
  AGENT_RUN_COST_ESTIMATE_SHOWN: 'app:agent_run_cost_estimate_shown',
  AGENT_RUN_APPROVAL_RESOLVED: 'app:agent_run_approval_resolved',
  AGENT_RUN_APPROVAL_ANSWER_FAILED: 'app:agent_run_approval_answer_failed',
  AGENT_RUN_APPROVAL_RECOVERY_ATTEMPTED:
    'app:agent_run_approval_recovery_attempted',
  AGENT_RUN_APPROVAL_RECOVERY_OUTCOME:
    'app:agent_run_approval_recovery_outcome',
  AGENT_RUN_APPROVAL_RECOVERY_SKIPPED:
    'app:agent_run_approval_recovery_skipped',
  AGENT_RUN_MODE_CHANGED: 'app:agent_run_mode_changed',
  AGENT_THREAD_STARTED: 'app:agent_thread_started',
  AGENT_CONSENT_NOT_OFFERED: 'app:agent_consent_not_offered',
  AGENT_CONSENT_OFFER_EXITED: 'app:agent_consent_offer_exited',
  AGENT_ONBOARDING_NOT_SHOWN: 'app:agent_onboarding_not_shown',
  AGENT_SEND_GATED: 'app:agent_send_gated',

  // Right Side Panel Widget Favorites
  WIDGET_FAVORITE_TOGGLED: 'app:widget_favorite_toggled',

  PROMPT_EDITOR_EXPOSURE: 'app:prompt_editor_exposure',
  PROMPT_EDITOR_OPENED: 'app:prompt_editor_opened',
  PROMPT_EDITOR_CLOSED: 'app:prompt_editor_closed',

  // Named Values Shadow Diff (Comfy.Workflow.NamedValuesRestore diagnostics)
  NAMED_VALUES_SHADOW_DIFF_MISMATCH: 'app:named_values_shadow_diff_mismatch',
  NAMED_VALUES_SHADOW_DIFF_SUMMARY: 'app:named_values_shadow_diff_summary',

  // Link deduplication diagnostics
  LINK_DEDUP_DROP: 'app:link_dedup_drop',

  VERSION_UPDATE_SURFACE_SHOWN: 'app:version_update_surface_shown',
  VERSION_UPDATE_SURFACE_RESOLVED: 'app:version_update_surface_resolved',
  MESSAGE_LIFECYCLE_RECORDED: 'app:message_lifecycle_recorded',

  // Page View
  PAGE_VIEW: 'app:page_view',

  // Network
  FETCH_TIMEOUT: 'app:fetch_timeout',
  FETCH_STATUS_RETRY: 'app:fetch_status_retry',
  JOB_FRAME_UNROUTED: 'app:job_frame_unrouted',

  RUN_ON_CLOUD_DIALOG_SHOWN: 'app:run_on_cloud_dialog_shown',
  RUN_ON_CLOUD_CHECK_FAILED: 'app:run_on_cloud_check_failed',
  RUN_ON_CLOUD_SAVE_FIRST_BLOCKED: 'app:run_on_cloud_save_first_blocked',
  RUN_ON_CLOUD_DIALOG_CLOSED: 'app:run_on_cloud_dialog_closed',
  RUN_ON_CLOUD_CHECK_STARTED: 'app:run_on_cloud_check_started',
  RUN_ON_CLOUD_PLATFORM_TAB_BLOCKED: 'app:run_on_cloud_platform_tab_blocked',

  LOCAL_MCP_EXPOSED: 'app:local_mcp_exposed',
  LOCAL_MCP_OPENED: 'app:local_mcp_opened',
  LOCAL_MCP_PATH_SELECTED: 'app:local_mcp_path_selected',
  LOCAL_MCP_CONNECTED: 'app:local_mcp_connected',
  LOCAL_MCP_DESKTOP_TOOLS_FAILED: 'app:local_mcp_desktop_tools_failed',

  CUSTOM_DEPLOYMENT_DIALOG_EXITED: 'platform:editor_deploy_exited',
  CUSTOM_DEPLOYMENT_DIALOG_OPENED: 'platform:editor_deploy_opened',
  CUSTOM_DEPLOYMENT_CREATE_CLICKED: 'platform:deployment_create_clicked',
  CUSTOM_DEPLOYMENT_LINK_CLICKED: 'platform:deployment_link_clicked',
  CUSTOM_DEPLOYMENT_OFFER_SHOWN: 'platform:editor_build_offer_shown',
  CUSTOM_DEPLOYMENT_OFFER_CLICKED: 'platform:editor_build_offer_clicked',
  CUSTOM_DEPLOYMENT_SWITCH_CLICKED: 'platform:editor_deployment_switch_clicked',
  CUSTOM_DEPLOYMENT_BUILD_FAILED: 'platform:editor_build_failed',

  PROJECTS_SWITCHER_OPENED: 'projects:switcher_opened',
  PROJECTS_PROJECT_SWITCHED: 'projects:project_switched',
  PROJECTS_UNSAVED_DIALOG_RESOLVED: 'projects:unsaved_dialog_resolved',
  PROJECTS_PROJECT_CREATED: 'projects:project_created',
  PROJECTS_MANAGE_PROJECT_CLICKED: 'projects:manage_project_clicked',
  PROJECTS_WORKFLOW_COPIED: 'projects:workflow_copied',
  PROJECTS_COPY_OPENED: 'projects:copy_opened',
  PROJECTS_WORKFLOW_DELETED: 'projects:workflow_deleted',
  PROJECTS_OWNER_NOTICE_VIEWED: 'projects:owner_notice_viewed',
  PROJECTS_ACTION_REFUSED: 'projects:action_refused',
  PROJECTS_RUN_TARGET_REPICKED: 'projects:run_target_repicked',
  PROJECTS_RUN_TARGET_FALLBACK_APPLIED: 'projects:run_target_fallback_applied',
  PROJECTS_RUN_TARGET_UNAVAILABLE_SHOWN:
    'projects:run_target_unavailable_shown',
  PROJECTS_PROJECT_UPDATED: 'projects:project_updated',
  PROJECTS_CREATE_BLOCKED_SHOWN: 'projects:create_blocked_shown',
  PROJECTS_UPGRADE_CLICKED: 'projects:upgrade_clicked',

  LINEAGE_PANEL_OPENED: 'lineage:panel_opened',
  LINEAGE_INPUTS_VIEWED: 'lineage:inputs_viewed',
  LINEAGE_PIN_VIEWED: 'lineage:pin_viewed',
  LINEAGE_EXPORT_CREATED: 'lineage:export_created',

  WORKSPACE_SCOPE_MISMATCH: 'workspace_scope_mismatch',
} as const

export type TelemetryEventName =
  | (typeof TelemetryEvents)[keyof typeof TelemetryEvents]
  | BillingTelemetryEventName
  | CheckoutJourneyTelemetryEventName
  | WebSessionTelemetryEvent['name']

export const OnboardingTourEvents: Record<
  OnboardingTourStage,
  TelemetryEventName
> = {
  not_started: TelemetryEvents.ONBOARDING_TOUR_NOT_STARTED,
  started: TelemetryEvents.ONBOARDING_TOUR_STARTED,
  step_shown: TelemetryEvents.ONBOARDING_TOUR_STEP_SHOWN,
  completed: TelemetryEvents.ONBOARDING_TOUR_COMPLETED,
  skipped: TelemetryEvents.ONBOARDING_TOUR_SKIPPED,
  nudge_shown: TelemetryEvents.ONBOARDING_TOUR_NUDGE_SHOWN,
  explore_templates_clicked:
    TelemetryEvents.ONBOARDING_TOUR_EXPLORE_TEMPLATES_CLICKED,
}

export const CANCELLATION_STAGE_EVENTS = {
  flow_opened: TelemetryEvents.SUBSCRIPTION_CANCEL_FLOW_OPENED,
  confirmed: TelemetryEvents.SUBSCRIPTION_CANCEL_CONFIRMED,
  abandoned: TelemetryEvents.SUBSCRIPTION_CANCEL_ABANDONED,
  failed: TelemetryEvents.SUBSCRIPTION_CANCEL_FAILED,
} as const

const executionTriggerSources = [
  'button',
  'keybinding',
  'legacy_ui',
  'unknown',
  'linear',
  'auto_queue',
] as const

export type ExecutionTriggerSource = (typeof executionTriggerSources)[number]

export function normalizeExecutionTriggerSource(
  value: unknown,
): ExecutionTriggerSource {
  return (
    executionTriggerSources.find((triggerSource) => triggerSource === value) ??
    'unknown'
  )
}

/**
 * Union type for all possible telemetry event properties
 */
export type TelemetryEventProperties =
  | AuthMetadata
  | OnboardingTourMetadata
  | AuthErrorMetadata
  | UnifiedAuthRetryMetadata
  | UnifiedAuthRefreshMetadata
  | WebSessionTelemetryEvent['properties']
  | SsoTelemetryEvent['properties']
  | ImageLoadFailureMetadata
  | AgentReplyMediaLoadFailureMetadata
  | AssetDownloadMetadata
  | BootstrapCompleteMetadata
  | SurveyResponses
  | TemplateMetadata
  | ExecutionContext
  | RunButtonProperties
  | ExecutionErrorMetadata
  | ExecutionSuccessMetadata
  | SharedWorkflowRunMetadata
  | CreditTopupMetadata
  | WorkflowImportMetadata
  | TemplateLibraryMetadata
  | TemplateLibraryClosedMetadata
  | PageVisibilityMetadata
  | TabCountMetadata
  | ShellLayoutMetadata
  | NodeSearchMetadata
  | NodeSearchResultMetadata
  | SearchQueryMetadata
  | TemplateFilterMetadata
  | SettingChangedMetadata
  | UiButtonClickMetadata
  | RunOnCloudTelemetryEvent['properties']
  | LocalMcpTelemetryEvent['properties']
  | CustomDeploymentTelemetryEvent['properties']
  | Exclude<ProjectsTelemetryEvent['properties'], undefined>
  | LineageTelemetryEvent['properties']
  | WidgetFavoriteToggledMetadata
  | PromptEditorExposureMetadata
  | PromptEditorOpenedMetadata
  | PromptEditorClosedMetadata
  | NamedValuesShadowDiffMismatchMetadata
  | NamedValuesShadowDiffSummaryMetadata
  | LinkDedupDropMetadata
  | VersionUpdateSurfaceShownMetadata
  | VersionUpdateSurfaceResolvedMetadata
  | MessageLifecycleRecordedMetadata
  | HelpCenterOpenedMetadata
  | HelpResourceClickedMetadata
  | HelpCenterClosedMetadata
  | WorkflowCreatedMetadata
  | EnterLinearMetadata
  | ShareFlowMetadata
  | ShareLinkOpenedMetadata
  | WorkflowLinkOpenedMetadata
  | WorkflowSavedMetadata
  | DefaultViewSetMetadata
  | SubscriptionMetadata
  | SubscriptionSuccessMetadata
  | WorkspaceInviteFailedMetadata
  | BillingTelemetryEvent
  | PaymentRecoveryShownMetadata
  | PaymentRecoveryClickedMetadata
  | BillingAddressCorrectionMetadata
  | BillingAddressSessionFailedMetadata
  | BillingAddressReturnedMetadata
  | TaxExemptionStatusMetadata
  | TaxExemptionSubmittedMetadata
  | TaxExemptionUploadFailedMetadata
  | AutoTopUpSkipShownMetadata
  | AutoTopUpSkipRecoveryClickedMetadata
  | CheckoutJourneyTelemetryEventPayload
  | AgentPaywallShownMetadata
  | AgentPaywallCtaMetadata
  | AgentCreditTransitionNoticeMetadata
  | FetchTimeoutMetadata
  | FetchStatusRetryMetadata
  | UnroutableJobFrameMetadata
  | WorkspaceScopeMismatchMetadata
