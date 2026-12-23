import {
  AUTH_TELEMETRY_EVENT,
  SESSION_TELEMETRY_EVENT,
  SSO_TELEMETRY_EVENT,
} from '@comfyorg/account-core/telemetry'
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
import type { BillingSource } from '@comfyorg/billing-contract'
import type {
  AgentRunMode,
  SubscriptionTier,
  WorkspaceWithRole,
} from '@comfyorg/ingest-types'
import type {
  AuthErrorMetadata,
  AuthFlowAction,
  AuthMethod,
  SsoTelemetryEvent,
  WebSessionTelemetryEvent,
} from '@comfyorg/account-core/telemetry'
import type { SessionRefreshOutcome } from '@comfyorg/account-core/session'

import type { AppMode } from '@comfyorg/graph-model/appMode'

export type { AuthMethod }

export type PaymentIntentSource = BillingSource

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

export interface UnifiedAuthRefreshMetadata {
  outcome: UnifiedAuthRefreshOutcome
  retry_count?: number
}

export interface AgentReplyMediaLoadFailureMetadata {
  media_kind: 'image' | 'video' | 'audio'
  url_type: 'api_view' | 'external' | 'other'
  resource_kind?: 'output' | 'temp' | 'input'
  environment: 'cloud' | 'desktop' | 'local'
  status?: number
}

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
  timed_out?: boolean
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
  resource_kind?: 'output' | 'input' | 'temp' | 'unspecified' | 'not_api_view'
  filename_kind?: 'content_hash' | 'template' | 'named' | 'none'
  page_age_ms?: number
  online?: boolean
  same_origin?: boolean
}

export interface AssetDownloadMetadata {
  outcome: 'completed' | 'failed'
  failure_kind?:
    | 'http'
    | 'network'
    | 'timeout'
    | 'abort'
    | 'body_read'
    | 'unknown'
  status?: number
  phase: 'headers' | 'body'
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

export interface BootstrapCompleteMetadata {
  total_ms: number
  outcome: 'completed' | 'failed' | 'timed_out'
  phase_count: number
  untraced_ms: number
  hidden_ms: number
  visible_ms: number
  phases: Record<string, number>
  pending?: string[]
  failure_phase?: string
  failure_error?: string
}

interface DefaultSurveySchemaResponses {
  intent?: string | string[]
  intentOther?: string
  experience?: string
  focus?: string
  source?: string
  sourceOther?: string
  source_social?: string
}

export interface SurveyResponses extends DefaultSurveySchemaResponses {
  familiarity?: string
  industry?: string
  useCase?: string
  making?: string[]
  role?: string
  teamSize?: string
  usage?: string
}

export type OnboardingTourStepStage =
  | 'not_started'
  | 'started'
  | 'step_shown'
  | 'completed'
  | 'skipped'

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

export interface OnboardingTourStepMetadata {
  tour: string
  step_count: number
  step_number?: number
  coach_id?: string
  skip_reason?: OnboardingTourSkipReason
  not_started_reason?: OnboardingTourNotStartedReason
}

export interface OnboardingTourNudgeMetadata {
  tour: string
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

export interface WorkspaceTelemetryContext {
  workspace_id: string
  workspace_type: WorkspaceWithRole['type']
  workspace_role: WorkspaceWithRole['role']
  workspace_tier: SubscriptionTier | null
  auth_rail: AuthRail
}

export interface WorkspaceScopeMismatchMetadata extends WorkspaceTelemetryContext {
  resolved_workspace_id: string
  resolved_workspace_type: WorkspaceWithRole['type'] | 'unknown'
}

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
  dock_state: ActionbarDockState
  agent_panel_open: boolean
}

export interface ExecutionContext {
  is_template: boolean
  workflow_name?: string
  template_source?: string
  template_category?: string
  template_tags?: string[]
  template_models?: string[]
  template_use_case?: string
  template_license?: string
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

export interface ExecutionErrorMetadata {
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

export interface ExecutionSuccessMetadata {
  jobId: string
}

export interface SharedWorkflowRunMetadata {
  job_id: string
  share_id: string
  view_mode: AppMode
  is_app_mode: boolean
}

export type ActionbarDockState = 'docked' | 'floating'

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
}

export interface CreditTopupMetadata {
  credit_amount: number
}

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
  open_source?:
    | 'file_button'
    | 'file_drop'
    | 'template'
    | 'shared_url'
    | 'unknown'
  share_id?: string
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

export type WorkflowOpenSource = NonNullable<
  WorkflowImportMetadata['open_source']
>

export interface TemplateLibraryMetadata {
  source:
    | 'sidebar'
    | 'menu'
    | 'command'
    | 'appbuilder'
    | 'first_run_nudge'
    | 'new_tab'
}

export interface TemplateLibraryClosedMetadata {
  template_selected: boolean
  time_spent_seconds: number
}

export interface PageVisibilityMetadata {
  visibility_state: 'visible' | 'hidden'
  agent_panel_open: boolean
}

export interface TabCountMetadata {
  tab_count: number
}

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

export interface SettingChangedMetadata {
  setting_id: string
  previous_value?: unknown
  new_value?: unknown
}

export interface NodeSearchMetadata {
  query: string
}

export type SearchSurface =
  | 'node_modal'
  | 'node_sidebar'
  | 'apps'
  | 'templates'
  | 'settings'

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
  | 'unknown'

export interface NodeAddedMetadata {
  node_type: string
  source: NodeAddSource
}

export interface NodeSearchResultMetadata {
  node_type: string
  last_query: string
}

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
        readonly usage_source: string
        readonly panel_opened_this_session: boolean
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

export type CustomDeploymentTelemetryEvent =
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
}
export type AgentConsentNotOfferedReason =
  | 'first_run_screen'
  | 'tour_active'
  | 'dialog_open'
  | 'boot_undecided'
  | 'storage_unavailable'
  | 'first_session_deferred'
export interface AgentConsentNotOfferedMetadata extends Record<
  string,
  unknown
> {
  reason: AgentConsentNotOfferedReason
}
export type AgentConsentOfferExit =
  | 'consent_unresolved'
  | 'consent_read_failed'
  | 'consent_already_accepted'
  | 'offer_in_flight'
  | 'card_already_seen'
  | 'activation_window_complete'
  | 'startup_probe_failed'
  | 'scope_changed_before_read'
  | 'scope_probe_failed'
  | 'scope_changed_after_read'
  | 'card_closed_before_mount'
export type AgentConsentOfferStage = 'load' | 'startup' | 'offer' | 'request'
export interface AgentConsentOfferExitedMetadata extends Record<
  string,
  unknown
> {
  exit: AgentConsentOfferExit
  stage: AgentConsentOfferStage
  retry_armed: boolean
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
export type AgentSessionRefusalReason = 'send_busy' | 'target_unavailable'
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
export type AgentSendGatedMetadata = AgentSendGateOutcome & {
  thread_id: string | null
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
export type AgentConsentDecision =
  | 'accepted'
  | 'rejected'
  | 'dismissed'
  | 'accept_not_persisted'
  | 'accepted_pending_sign_in'
export interface AgentConsentResolvedMetadata extends Record<string, unknown> {
  decision: AgentConsentDecision
  save_error_shown: boolean
}
export type AgentOnboardingAction = 'next' | 'finish' | 'skip'
export type AgentOnboardingCard = 'intro' | 'workflow' | 'history'
export interface AgentOnboardingStepMetadata extends Record<string, unknown> {
  step: number
  card: AgentOnboardingCard
  total: number
  action: AgentOnboardingAction
}
export type AgentInputMethod =
  | 'typed'
  | 'suggestion'
  | 'edited'
  | 'error_context'
  | 'selection_toolbox'
  | 'selection_toolbox_suggestion'
export type AgentStarterPromptId =
  | 'slot_1'
  | 'slot_2'
  | 'slot_3'
  | 'slot_4'
  | 'slot_5'
  | 'fix_issues'
  | 'unregistered'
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
export type AgentCreditUsageVariant = 'control' | 'treatment'
export interface AgentCreditUsageExposureMetadata extends Record<
  string,
  unknown
> {
  variant: AgentCreditUsageVariant
  '$feature/agent-credit-usage-summary': AgentCreditUsageVariant
}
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
  prompt_index: number
  prompt_count: number
  visible_prompt_count: number
  prompt_text_hash: string
  locale: string
  click_id: string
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
  thread_id: string | null
  workflow_id: string | null
  client_message_id: string
  input_method: AgentInputMethod
  starter_prompt_id: AgentStarterPromptId | null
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

export interface AgentGraphProjectionMetadata extends Record<string, unknown> {
  op_id: string | null
  op_count: number
  sequence: number
  stage: AgentGraphProjectionStage
  added_count: number
  removed_count: number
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
  | 'other'

export interface AgentErrorMetadata extends Record<string, unknown> {
  error_class: AgentErrorClass
  failure_stage: 'pre_acceptance' | 'post_acceptance'
  retryable: boolean
  turn_accepted: boolean
  ui_treatment: 'inline_notice' | 'error_overlay' | 'toast' | 'none'
  request_path?: AgentRequestPath
  request_status?: number
  request_error?: AgentRequestErrorName
  /** Only on a failed send: whether the send's own 60s deadline fired. */
  request_timed_out?: boolean
  /** Only on a failed send: whole seconds from POST start to the failure. */
  request_elapsed_s?: number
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

export interface WidgetFavoriteToggledMetadata {
  node_type: string
  widget_name: string
  widget_type: string
  is_favorited: boolean
  source: 'right_side_panel'
}

export type PromptEditorSurfaceVariant = 'control' | 'panel'
interface PromptEditorExperimentMetadata {
  '$feature/prompt-editor-surface': PromptEditorSurfaceVariant
}
export interface PromptEditorExposureMetadata
  extends Record<string, unknown>, PromptEditorExperimentMetadata {
  variant: PromptEditorSurfaceVariant
}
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

export interface LinkDedupDropMetadata {
  droppedLinkId: number
  survivorLinkId: number
  target: string
}

export interface NamedValuesShadowDiffMismatchMetadata {
  node_type: string
  pack_id?: string
  mismatch_widget_count: number
  checked_widget_count: number
  had_named_field: boolean
  has_on_serialize_hook: boolean
  has_on_configure_hook: boolean
}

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

export interface VersionUpdateSurfaceShownMetadata {
  surface: VersionUpdateSurface
  release_version: string
  current_version: string
  attention: 'low' | 'medium' | 'high'
}

export interface VersionUpdateSurfaceResolvedMetadata {
  surface: VersionUpdateSurface
  release_version: string
  action: VersionUpdateSurfaceAction
}

export interface HelpCenterOpenedMetadata {
  source: 'menu' | 'topbar' | 'sidebar'
}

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

export interface HelpCenterClosedMetadata {
  time_spent_seconds: number
}

export interface WorkflowCreatedMetadata {
  workflow_type: 'blank' | 'default'
  previous_workflow_had_nodes: boolean
}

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
  surface: AgentPaywallSurface
}

export interface SubscriptionCancellationMetadata {
  current_tier?: string
  cycle?: BillingCycle
  source?: 'cancel_plan_menu' | 'manage_subscription_button'
  end_date?: string
  error_message?: string
}

export interface ResubscribeClickMetadata {
  source: ResubscribeSource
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
  billing_op_id?: string
  value?: number
  currency?: string
  ecommerce?: EcommerceMetadata
  operation?: 'resubscribe'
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

export type FetchStatusRetryOutcome =
  | 'recovered'
  | 'exhausted'
  | 'retry_after_too_long'
  | 'timeout_budget'
  | 'failed'

export interface FetchStatusRetryMetadata {
  transport: 'fetch' | 'axios'
  method: string
  host: string
  route: string
  attempts: number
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
  trackAssetDownload?(metadata: AssetDownloadMetadata): void
  trackUserLoggedIn?(): void
  trackCatalogTemplatesSessionStarted?(): void
  trackCatalogTemplatesRecovered?(): void
  trackBootstrapComplete?(metadata: BootstrapCompleteMetadata): void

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

  trackCheckoutJourneyEvent?(event: CheckoutJourneyTelemetryEvent): void

  trackAgentPaywallShown?(metadata: AgentPaywallShownMetadata): void
  trackAgentPaywallCtaClicked?(metadata: AgentPaywallCtaMetadata): void
  trackAgentCreditTransitionNotice?(
    metadata: AgentCreditTransitionNoticeMetadata,
  ): void

  trackSurvey?(stage: 'opened' | 'submitted', responses?: SurveyResponses): void
  trackInAppSurvey?(stage: InAppSurveyStage, event: InAppSurveyEvent): void

  trackOnboardingTour?(
    stage: OnboardingTourStepStage,
    metadata: OnboardingTourStepMetadata,
  ): void
  trackOnboardingTour?(
    stage: OnboardingTourNudgeStage,
    metadata: OnboardingTourNudgeMetadata,
  ): void

  trackEmailVerification?(stage: 'opened' | 'requested' | 'completed'): void

  trackTemplate?(metadata: TemplateMetadata): void
  trackTemplateLibraryOpened?(metadata: TemplateLibraryMetadata): void
  trackTemplateLibraryClosed?(metadata: TemplateLibraryClosedMetadata): void

  trackWorkflowImported?(metadata: WorkflowImportMetadata): void
  trackWorkflowOpened?(metadata: WorkflowImportMetadata): void
  trackWorkflowLinkOpened?(metadata: WorkflowLinkOpenedMetadata): void
  trackWorkflowSaved?(metadata: WorkflowSavedMetadata): void
  trackDefaultViewSet?(metadata: DefaultViewSetMetadata): void
  trackEnterLinear?(metadata: EnterLinearMetadata): void
  trackShareFlow?(metadata: ShareFlowMetadata): void
  trackShareLinkOpened?(metadata: ShareLinkOpenedMetadata): void

  trackPageVisibilityChanged?(metadata: PageVisibilityMetadata): void

  trackTabCount?(metadata: TabCountMetadata): void

  trackShellLayout?(metadata: ShellLayoutMetadata): void

  trackNodeSearch?(metadata: NodeSearchMetadata): void
  trackNodeSearchResultSelected?(metadata: NodeSearchResultMetadata): void

  trackSearchQuery?(metadata: SearchQueryMetadata): void

  trackNodeAdded?(metadata: NodeAddedMetadata): void

  trackTemplateFilterChanged?(metadata: TemplateFilterMetadata): void

  trackVersionUpdateSurfaceShown?(
    metadata: VersionUpdateSurfaceShownMetadata,
  ): void
  trackVersionUpdateSurfaceResolved?(
    metadata: VersionUpdateSurfaceResolvedMetadata,
  ): void

  trackHelpCenterOpened?(metadata: HelpCenterOpenedMetadata): void
  trackHelpResourceClicked?(metadata: HelpResourceClickedMetadata): void
  trackHelpCenterClosed?(metadata: HelpCenterClosedMetadata): void

  trackWorkflowCreated?(metadata: WorkflowCreatedMetadata): void

  trackWorkflowExecution?(): void
  trackExecutionOutcome?(metadata: ExecutionOutcomeMetadata): void
  trackRunImageOutput?(metadata: RunImageOutputMetadata): void
  trackExecutionError?(metadata: ExecutionErrorMetadata): void
  trackExecutionSuccess?(metadata: ExecutionSuccessMetadata): void
  trackSharedWorkflowRun?(metadata: SharedWorkflowRunMetadata): void

  trackSettingChanged?(metadata: SettingChangedMetadata): void

  trackUiButtonClicked?(metadata: UiButtonClickMetadata): void

  trackRunOnCloudEvent?(event: RunOnCloudTelemetryEvent): void

  trackLocalMcpEvent?(event: LocalMcpTelemetryEvent): void

  trackCustomDeploymentEvent?(event: CustomDeploymentTelemetryEvent): void

  trackProjectsEvent?(event: ProjectsTelemetryEvent): void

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

  trackWidgetFavoriteToggled?(metadata: WidgetFavoriteToggledMetadata): void

  trackPromptEditorExposure?(metadata: PromptEditorExposureMetadata): void
  trackPromptEditorOpened?(metadata: PromptEditorOpenedMetadata): void
  trackPromptEditorClosed?(metadata: PromptEditorClosedMetadata): void

  trackNamedValuesShadowDiffMismatch?(
    metadata: NamedValuesShadowDiffMismatchMetadata,
  ): void
  trackNamedValuesShadowDiffSummary?(
    metadata: NamedValuesShadowDiffSummaryMetadata,
  ): void

  trackLinkDedupDrop?(metadata: LinkDedupDropMetadata): void

  trackPageView?(pageName: string, properties?: PageViewMetadata): void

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

export const TelemetryEvents = {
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
  ASSET_DOWNLOAD_COMPLETED: 'app:asset_download_completed',
  ASSET_DOWNLOAD_FAILED: 'app:asset_download_failed',
  BOOTSTRAP_COMPLETE: 'app:bootstrap_complete',
  THEME_LOADED: 'app:theme_loaded',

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

  ...BILLING_TELEMETRY_EVENTS,

  USER_SURVEY_OPENED: 'app:user_survey_opened',
  USER_SURVEY_SUBMITTED: 'app:user_survey_submitted',

  IN_APP_SURVEY_SHOWN: 'survey shown',
  IN_APP_SURVEY_SENT: 'survey sent',
  IN_APP_SURVEY_DISMISSED: 'survey dismissed',

  ONBOARDING_TOUR_NOT_STARTED: 'app:onboarding_tour_not_started',
  ONBOARDING_TOUR_STARTED: 'app:onboarding_tour_started',
  ONBOARDING_TOUR_STEP_SHOWN: 'app:onboarding_tour_step_shown',
  ONBOARDING_TOUR_COMPLETED: 'app:onboarding_tour_completed',
  ONBOARDING_TOUR_SKIPPED: 'app:onboarding_tour_skipped',
  ONBOARDING_TOUR_NUDGE_SHOWN: 'app:onboarding_tour_nudge_shown',
  ONBOARDING_TOUR_EXPLORE_TEMPLATES_CLICKED:
    'app:onboarding_tour_explore_templates_clicked',

  FIRST_RUN_SCREEN_DISMISSED: 'app:first_run_screen_dismissed',

  USER_EMAIL_VERIFY_OPENED: 'app:user_email_verify_opened',
  USER_EMAIL_VERIFY_REQUESTED: 'app:user_email_verify_requested',
  USER_EMAIL_VERIFY_COMPLETED: 'app:user_email_verify_completed',

  TEMPLATE_WORKFLOW_OPENED: 'app:template_workflow_opened',
  TEMPLATE_LIBRARY_OPENED: 'app:template_library_opened',
  TEMPLATE_LIBRARY_CLOSED: 'app:template_library_closed',

  WORKFLOW_IMPORTED: 'app:workflow_imported',
  WORKFLOW_OPENED: 'app:workflow_opened',
  WORKFLOW_LINK_OPENED: 'app:workflow_link_opened',
  ENTER_LINEAR_MODE: 'app:app_mode_opened',
  SHARE_FLOW: 'app:share_flow',
  SHARE_LINK_OPENED: 'app:share_link_opened',

  PAGE_VISIBILITY_CHANGED: 'app:page_visibility_changed',

  TAB_COUNT_TRACKING: 'app:tab_count_tracking',

  SHELL_LAYOUT: 'app:shell_layout',

  NODE_SEARCH: 'app:node_search',
  NODE_SEARCH_RESULT_SELECTED: 'app:node_search_result_selected',
  SEARCH_QUERY: 'app:search_query',
  NODE_ADDED: 'app:node_added_to_workflow',

  TEMPLATE_FILTER_CHANGED: 'app:template_filter_changed',

  SETTING_CHANGED: 'app:setting_changed',

  HELP_CENTER_OPENED: 'app:help_center_opened',
  HELP_RESOURCE_CLICKED: 'app:help_resource_clicked',
  HELP_CENTER_CLOSED: 'app:help_center_closed',

  WORKFLOW_CREATED: 'app:workflow_created',
  WORKFLOW_SAVED: 'app:workflow_saved',
  DEFAULT_VIEW_SET: 'app:default_view_set',

  EXECUTION_START: 'execution_start',
  EXECUTION_ERROR: 'execution_error',
  EXECUTION_SUCCESS: 'execution_success',
  SHARED_WORKFLOW_RUN: 'app:shared_workflow_run',
  UI_BUTTON_CLICKED: 'app:ui_button_clicked',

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

  WIDGET_FAVORITE_TOGGLED: 'app:widget_favorite_toggled',

  PROMPT_EDITOR_EXPOSURE: 'app:prompt_editor_exposure',
  PROMPT_EDITOR_OPENED: 'app:prompt_editor_opened',
  PROMPT_EDITOR_CLOSED: 'app:prompt_editor_closed',

  NAMED_VALUES_SHADOW_DIFF_MISMATCH: 'app:named_values_shadow_diff_mismatch',
  NAMED_VALUES_SHADOW_DIFF_SUMMARY: 'app:named_values_shadow_diff_summary',

  LINK_DEDUP_DROP: 'app:link_dedup_drop',

  VERSION_UPDATE_SURFACE_SHOWN: 'app:version_update_surface_shown',
  VERSION_UPDATE_SURFACE_RESOLVED: 'app:version_update_surface_resolved',

  PAGE_VIEW: 'app:page_view',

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
  | WidgetFavoriteToggledMetadata
  | PromptEditorExposureMetadata
  | PromptEditorOpenedMetadata
  | PromptEditorClosedMetadata
  | NamedValuesShadowDiffMismatchMetadata
  | NamedValuesShadowDiffSummaryMetadata
  | LinkDedupDropMetadata
  | VersionUpdateSurfaceShownMetadata
  | VersionUpdateSurfaceResolvedMetadata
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
