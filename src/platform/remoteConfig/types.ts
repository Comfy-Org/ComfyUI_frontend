import type { GetFeaturesResponses } from '@comfyorg/ingest-types'
import type { PostHogConfig } from 'posthog-js'

import type { TelemetryEventName } from '@comfyorg/telemetry/types'

export type { TurnstileMode } from '@comfyorg/account-core/turnstile'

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

type OnboardingSurveyFieldType = 'single' | 'multi' | 'text'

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
  manager_survey_url?: string
  cancellation_survey_id?: string
  'agent-in-app-experience'?: boolean
  'Comfy.Agent.CrdtDebug'?: boolean
  partner_node_governance_enabled?: boolean
  partner_run_gate_enabled?: boolean
  partner_node_token?: boolean
  deployment_start_enabled?: boolean
  user_secrets_enabled?: boolean
  node_library_essentials_enabled?: boolean
  supports_model_type_tags?: boolean
  free_tier_credits?: number
  new_free_tier_subscriptions?: boolean
  comfyhub_upload_enabled?: boolean
  comfyhub_profile_gate_enabled?: boolean
  deployment_compatibility_marks_enabled?: boolean
  late_custom_nodes_enabled?: boolean
  runtime_library_models_enabled?: boolean
  hosted_billing_destination?: string
  web_session_lapse_recovery_enabled?: boolean
  sso_enabled?: boolean
  local_web_sso?: boolean
  local_mcp_connect?: boolean
  billing_control_enabled?: boolean
  member_credit_limits_enabled?: boolean
  workspace_budgets_hard_caps_enabled?: boolean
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
  stripe_publishable_key?: string
  billing_web_url?: string
  signup_turnstile?: string
}
