import type { GetFeaturesResponses } from '@comfyorg/ingest-types'
import type { TelemetryEventName } from '@comfyorg/telemetry/types'
import type { PostHogConfig } from 'posthog-js'

export type { TurnstileMode } from '@comfyorg/account-core/turnstile'

/**
 * Server health alert configuration from the backend
 */
type ServerHealthAlert = {
  message: string
  tooltip?: string
  severity?: 'info' | 'warning' | 'error'
  badge?: string
}

type FirebaseRuntimeConfig = {
  apiKey: string
  authDomain: string
  databaseURL?: string
  projectId: string
  storageBucket: string
  messagingSenderId: string
  appId: string
  measurementId?: string
}

/**
 * Server-driven onboarding survey schema.
 *
 * The backend ships the entire form definition so onboarding questions can
 * be tweaked without a frontend release. Field types map 1:1 to a component
 * in our internal UI library — see `DynamicSurveyField.vue`.
 */
type OnboardingSurveyFieldType = 'single' | 'multi' | 'text'

/**
 * A translatable string. Either:
 * - a single literal (treated as the fallback in any locale), or
 * - a locale → text map, e.g. `{ en: 'Personal use', ko: '개인 용도' }`,
 *   so the backend can ship translations without a frontend release.
 */
export type LocalizedString = string | Record<string, string>

export type OnboardingSurveyOption = {
  value: string
  label?: LocalizedString
  labelKey?: string
  icon?: string
}

export type OnboardingSurveyFieldCondition = {
  field: string
  equals?: string | string[]
}

export type OnboardingSurveyField = {
  id: string
  type: OnboardingSurveyFieldType
  labelKey?: string
  label?: LocalizedString
  options?: OnboardingSurveyOption[]
  required?: boolean
  randomize?: boolean
  allowOther?: boolean
  otherFieldId?: string
  placeholder?: string
  showWhen?: OnboardingSurveyFieldCondition
}

export type OnboardingSurvey = {
  version: number
  introKey?: string
  fields: OnboardingSurveyField[]
}

/**
 * Remote configuration type
 * Configuration fetched from the server at runtime
 */
export type RemoteConfig = Partial<GetFeaturesResponses[200]> & {
  gtm_container_id?: string
  ga_measurement_id?: string
  mixpanel_token?: string
  posthog_project_token?: string
  posthog_api_host?: string
  posthog_config?: Partial<PostHogConfig>
  syftdata_source_id?: string
  customer_io?: {
    write_key?: string
    site_id?: string
    user_id?: string
  }
  subscription_required?: boolean
  server_health_alert?: ServerHealthAlert
  comfy_api_base_url?: string
  comfy_cloud_base_url?: string
  comfy_platform_base_url?: string
  firebase_config?: FirebaseRuntimeConfig
  firebase_env?: 'dev'
  telemetry_disabled_events?: TelemetryEventName[]
  enable_telemetry?: boolean
  model_upload_button_enabled?: boolean
  private_models_enabled?: boolean
  onboarding_survey_enabled?: boolean
  onboarding_survey?: OnboardingSurvey
  signed_out_reroute_enabled?: boolean
  /** Full hosted (external) survey URL embedded in the Nodes Manager modal on Cloud. */
  manager_survey_url?: string
  cancellation_survey_id?: string
  'agent-in-app-experience'?: boolean
  'Comfy.Agent.CrdtDebug'?: boolean
  partner_node_governance_enabled?: boolean
  /** Kill switch for the local partner-nodes run gate; defaults on client-side. */
  partner_run_gate_enabled?: boolean
  /** Local prompts carry a renewable partner-node token instead of the workspace token. */
  partner_node_token?: boolean
  /** Offers Start on a stopped deployment in the Run bar's deployment menu. */
  deployment_start_enabled?: boolean
  user_secrets_enabled?: boolean
  /** Shows Settings > AI assistants (MCP) on Cloud. */
  mcp_settings_enabled?: boolean
  node_library_essentials_enabled?: boolean
  supports_model_type_tags?: boolean
  free_tier_credits?: number
  new_free_tier_subscriptions?: boolean
  comfyhub_upload_enabled?: boolean
  comfyhub_profile_gate_enabled?: boolean
  /** The deployment switcher's marks of which deployments can run the open workflow; its own off switch, per workspace. */
  deployment_compatibility_marks_enabled?: boolean
  /** The editor opens after 2 s of custom node scripts and turns the late ones on when they arrive. */
  late_custom_nodes_enabled?: boolean
  /** Model dropdowns on a picked deployment also list the workspace's own library models. */
  runtime_library_models_enabled?: boolean
  // Raw, unvalidated wire value ('stripe' | 'billing_web' by contract). Always
  // funnel it through normalizeHostedBillingDestination before trusting it.
  hosted_billing_destination?: string
  web_session_lapse_recovery_enabled?: boolean
  sso_enabled?: boolean
  local_web_sso?: boolean
  /** Comfy MCP connect surface on local installs. Never served on Cloud. */
  local_mcp_connect?: boolean
  billing_control_enabled?: boolean
  member_credit_limits_enabled?: boolean
  workspace_budgets_hard_caps_enabled?: boolean
  lineage_panel_enabled?: boolean
  open_latest_saved_workflow_enabled?: boolean
  billing_new_ux_enabled?: boolean
  billing_auto_top_up_at_checkout_enabled?: boolean
  billing_address_correction_enabled?: boolean
  tax_exemption_upload_enabled?: boolean
  v1_payment_recovery?: boolean
  unified_billing_settings?: boolean
  auto_top_up_tax_notice_enabled?: boolean
  oauth_consent_switch_account_enabled?: boolean
  sentry_dsn?: string
  turnstile_sitekey?: string
  /** Absent when the backend has no key configured, not an empty string; always sanitize with the reader before trusting it. */
  stripe_publishable_key?: string
  /** Absent when this environment has no billing-web deployment yet; always validate with getBillingWebUrl before trusting it. */
  billing_web_url?: string
  // Raw, unvalidated wire value (a server typo like 'enfroce' is possible).
  // Always funnel it through normalizeTurnstileMode before trusting it as a
  // TurnstileMode — that resolver is the single narrowing boundary.
  signup_turnstile?: string
}
