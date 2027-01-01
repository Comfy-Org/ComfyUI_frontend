import type { GetFeaturesResponse } from '@comfyorg/ingest-types'
import { useTelemetry } from '@comfyorg/telemetry'
import { getActivePinia } from 'pinia'
import { computed, reactive, readonly, watchEffect } from 'vue'

import { normalizeHostedBillingDestination } from '@/platform/billing/billingWeb'
import {
  opensLocalBillingHandoff,
  showsCloudBillingNewUxOnLocal,
} from '@/platform/billing/localBillingWebEnabled'
import { isCloud, isNightly } from '@/platform/distribution/types'
import { localOpenOnCloudRollout } from '@/platform/openOnCloud/localOpenOnCloudRollout'
import { useRemoteConfigStore } from '@/platform/remoteConfig/remoteConfigStore'
import { ServerFeatureFlag } from '@/platform/remoteConfig/serverFeatureFlag'
import { api } from '@/scripts/api'
import { getDevOverride } from '@/utils/devFeatureFlagOverride'
import { getSessionOverride } from '@/utils/sessionFeatureFlagOverride'

function reportFeatureFlagEvaluation<T>(flagKey: string, value: T): T {
  useTelemetry()?.trackFeatureFlagEvaluation(flagKey, value)
  return value
}

/**
 * Resolves a feature flag value with session override > dev override >
 * remoteConfig > serverFeature priority.
 */
function resolveFlag<T>(
  flagKey: string,
  remoteConfigValue: T | undefined,
  defaultValue: T,
): T {
  const sessionOverride = getSessionOverride<T>(flagKey)
  if (sessionOverride !== undefined) return sessionOverride

  const override = getDevOverride<T>(flagKey)
  if (override !== undefined) return override
  return remoteConfigValue ?? api.getServerFeature(flagKey, defaultValue)
}

function resolveStrictBooleanFlag(
  flagKey: string,
  remoteConfigValue: unknown,
): boolean {
  try {
    return resolveFlag<unknown>(flagKey, remoteConfigValue, false) === true
  } catch {
    return false
  }
}

type RemoteConfigStore = ReturnType<typeof useRemoteConfigStore>

/**
 * Resolves a per-user, Cloud-only flag that selects backend behavior. Off the
 * Cloud build it is always false; during the auth window it falls back to the
 * cached session value so anonymous bootstrap config cannot route the user to
 * the wrong backend before authenticated config confirms the flag.
 */
function resolveAuthGatedFlag(
  store: RemoteConfigStore,
  flagKey: string,
  remoteConfigValue: boolean | undefined,
  cachedValue: boolean | undefined,
): boolean {
  const sessionOverride = getSessionOverride<boolean>(flagKey)
  if (sessionOverride !== undefined) return sessionOverride

  const override = getDevOverride<boolean>(flagKey)
  if (override !== undefined) return override

  if (!isCloud) return false
  if (!store.isAuthenticatedConfigLoaded) return cachedValue ?? false

  return remoteConfigValue ?? api.getServerFeature(flagKey, false)
}

/**
 * Resolves a per-user allowlist flag. Before the first authenticated answer it
 * is off; after one, a failed refresh falls back to that answer so a blip
 * cannot pull a granted surface out from under the user mid-session. Unlike
 * `resolveAuthGatedFlag` the fallback is never read from storage — a persisted
 * grant is what let one browser show the surface while another hid it for the
 * same account (PM-1707).
 */
function resolveWhitelistFlag(
  store: RemoteConfigStore,
  flagKey: string,
  remoteConfigValue: boolean | undefined,
): boolean {
  const sessionOverride = getSessionOverride<boolean>(flagKey)
  if (sessionOverride !== undefined) return sessionOverride

  const override = getDevOverride<boolean>(flagKey)
  if (override !== undefined) return override

  if (!isCloud) return false
  if (!store.isAuthenticatedConfigLoaded)
    return (
      store.agentGrant === true &&
      (store.agentGrantValidUntil ?? 0) > Date.now()
    )

  return remoteConfigValue === true
}

/**
 * Composable for reactive access to server-side feature flags
 */
export function useFeatureFlags() {
  const ownerStore = getActivePinia() ? useRemoteConfigStore() : undefined
  const remoteConfigStore = () => ownerStore ?? useRemoteConfigStore()
  const remoteConfig = () => remoteConfigStore().config
  const hostedBillingDestination = () =>
    normalizeHostedBillingDestination(
      resolveFlag(
        ServerFeatureFlag.HOSTED_BILLING_DESTINATION,
        remoteConfig().hosted_billing_destination,
        'stripe',
      ),
    )

  const flags = reactive({
    get supportsPreviewMetadata() {
      return api.getServerFeature(ServerFeatureFlag.SUPPORTS_PREVIEW_METADATA)
    },
    get maxUploadSize() {
      return api.getServerFeature<GetFeaturesResponse['max_upload_size']>(
        ServerFeatureFlag.MAX_UPLOAD_SIZE,
      )
    },
    get supportsManagerV4() {
      return api.getServerFeature(ServerFeatureFlag.MANAGER_SUPPORTS_V4)
    },
    get modelUploadButtonEnabled() {
      return resolveFlag(
        ServerFeatureFlag.MODEL_UPLOAD_BUTTON_ENABLED,
        remoteConfig().model_upload_button_enabled,
        false,
      )
    },
    get assetDeletionEnabled() {
      return resolveFlag(
        ServerFeatureFlag.ASSET_DELETION_ENABLED,
        undefined,
        false,
      )
    },
    get privateModelsEnabled() {
      return resolveFlag(
        ServerFeatureFlag.PRIVATE_MODELS_ENABLED,
        remoteConfig().private_models_enabled,
        false,
      )
    },
    get onboardingSurveyEnabled() {
      return resolveFlag(
        ServerFeatureFlag.ONBOARDING_SURVEY_ENABLED,
        remoteConfig().onboarding_survey_enabled,
        false,
      )
    },
    get signedOutRerouteEnabled() {
      return resolveFlag(
        ServerFeatureFlag.SIGNED_OUT_REROUTE_ENABLED,
        remoteConfig().signed_out_reroute_enabled,
        false,
      )
    },
    get partnerNodeGovernanceEnabled() {
      return resolveFlag(
        ServerFeatureFlag.PARTNER_NODE_GOVERNANCE_ENABLED,
        remoteConfig().partner_node_governance_enabled,
        false,
      )
    },
    get partnerRunGateEnabled() {
      return resolveFlag(
        ServerFeatureFlag.PARTNER_RUN_GATE_ENABLED,
        remoteConfig().partner_run_gate_enabled,
        true,
      )
    },
    get deploymentStartEnabled() {
      return resolveStrictBooleanFlag(
        ServerFeatureFlag.DEPLOYMENT_START_ENABLED,
        remoteConfig().deployment_start_enabled,
      )
    },
    get partnerNodeTokenEnabled() {
      return resolveStrictBooleanFlag(
        ServerFeatureFlag.PARTNER_NODE_TOKEN,
        remoteConfig().partner_node_token,
      )
    },
    get userSecretsEnabled() {
      return resolveFlag(
        ServerFeatureFlag.USER_SECRETS_ENABLED,
        remoteConfig().user_secrets_enabled,
        false,
      )
    },
    get nodeReplacementsEnabled() {
      return api.getServerFeature(ServerFeatureFlag.NODE_REPLACEMENTS, false)
    },
    get openOnCloudEnabled() {
      const served = isCloud
        ? remoteConfig().open_on_cloud_enabled
        : (localOpenOnCloudRollout.value?.open_on_cloud_enabled ?? false)
      return resolveStrictBooleanFlag(
        ServerFeatureFlag.OPEN_ON_CLOUD_ENABLED,
        served,
      )
    },
    get openOnCloudModelUploadEnabled(): boolean {
      return (
        this.openOnCloudEnabled &&
        localOpenOnCloudRollout.value?.open_on_cloud_model_upload_enabled ===
          true
      )
    },
    get openOnCloudUseLocalAgentEnabled() {
      const served = isCloud
        ? remoteConfig().open_on_cloud_use_local_agent_enabled
        : (localOpenOnCloudRollout.value
            ?.open_on_cloud_use_local_agent_enabled ?? false)
      return resolveStrictBooleanFlag(
        ServerFeatureFlag.OPEN_ON_CLOUD_USE_LOCAL_AGENT_ENABLED,
        served,
      )
    },
    get deployToCloud() {
      return api.getServerFeature(ServerFeatureFlag.DEPLOY_TO_CLOUD, false)
    },
    get nodeLibraryEssentialsEnabled() {
      return resolveFlag(
        ServerFeatureFlag.NODE_LIBRARY_ESSENTIALS_ENABLED,
        remoteConfig().node_library_essentials_enabled,
        isNightly || import.meta.env.DEV,
      )
    },
    get comfyHubUploadEnabled() {
      return resolveFlag(
        ServerFeatureFlag.COMFYHUB_UPLOAD_ENABLED,
        remoteConfig().comfyhub_upload_enabled,
        false,
      )
    },
    get comfyHubProfileGateEnabled() {
      return resolveFlag(
        ServerFeatureFlag.COMFYHUB_PROFILE_GATE_ENABLED,
        remoteConfig().comfyhub_profile_gate_enabled,
        false,
      )
    },
    get deploymentCompatibilityMarksEnabled() {
      return resolveFlag(
        ServerFeatureFlag.DEPLOYMENT_COMPATIBILITY_MARKS_ENABLED,
        remoteConfig().deployment_compatibility_marks_enabled,
        false,
      )
    },
    get runtimeLibraryModelsEnabled() {
      return resolveFlag(
        ServerFeatureFlag.RUNTIME_LIBRARY_MODELS_ENABLED,
        remoteConfig().runtime_library_models_enabled,
        false,
      )
    },
    /** The model folders an uploaded model file may go into; empty when uploads are off. */
    get modelUploadFolders(): readonly string[] {
      return resolveFlag<readonly string[]>(
        ServerFeatureFlag.MODEL_UPLOAD_FOLDERS,
        remoteConfig().model_upload_folders,
        [],
      )
    },
    get lateCustomNodesEnabled() {
      return resolveFlag(
        ServerFeatureFlag.LATE_CUSTOM_NODES_ENABLED,
        remoteConfig().late_custom_nodes_enabled,
        false,
      )
    },
    get customDeploymentsEditorEnabled() {
      return resolveStrictBooleanFlag(
        ServerFeatureFlag.CUSTOM_DEPLOYMENTS_EDITOR_ENABLED,
        remoteConfig().custom_deployments_editor_enabled,
      )
    },
    get hostedBillingDestination() {
      return hostedBillingDestination()
    },
    get hostedBillingWebEnabled() {
      return hostedBillingDestination() === 'billing_web'
    },
    get showSignInButton(): boolean | undefined {
      return api.getServerFeature<boolean | undefined>(
        ServerFeatureFlag.SHOW_SIGNIN_BUTTON,
        undefined,
      )
    },
    get webSessionLapseRecoveryEnabled() {
      return resolveFlag(
        ServerFeatureFlag.WEB_SESSION_LAPSE_RECOVERY_ENABLED,
        remoteConfig().web_session_lapse_recovery_enabled,
        false,
      )
    },
    get ssoEnabled() {
      if (!isCloud) return false

      return resolveStrictBooleanFlag(
        ServerFeatureFlag.SSO_ENABLED,
        remoteConfig().sso_enabled,
      )
    },
    /** Browser sign-in for a local ComfyUI that Desktop does not host. */
    get localWebSsoEnabled() {
      if (isCloud) return false

      return resolveStrictBooleanFlag(
        ServerFeatureFlag.LOCAL_WEB_SSO,
        remoteConfig().local_web_sso,
      )
    },
    /** Comfy MCP connect surface; local installs only, off unless served true. */
    get localMcpConnectEnabled() {
      if (isCloud) return false

      return resolveStrictBooleanFlag(
        ServerFeatureFlag.LOCAL_MCP_CONNECT,
        remoteConfig().local_mcp_connect,
      )
    },
    get billingControlEnabled() {
      return resolveAuthGatedFlag(
        remoteConfigStore(),
        ServerFeatureFlag.BILLING_CONTROL_ENABLED,
        remoteConfig().billing_control_enabled,
        remoteConfigStore().cachedBillingControlEnabled,
      )
    },
    get memberCreditLimitsEnabled() {
      return resolveStrictBooleanFlag(
        ServerFeatureFlag.MEMBER_CREDIT_LIMITS_ENABLED,
        remoteConfig().member_credit_limits_enabled,
      )
    },
    get workspaceBudgetsHardCapsEnabled() {
      return resolveStrictBooleanFlag(
        ServerFeatureFlag.WORKSPACE_BUDGETS_HARD_CAPS_ENABLED,
        remoteConfig().workspace_budgets_hard_caps_enabled,
      )
    },
    get billingNewUxEnabled() {
      return resolveStrictBooleanFlag(
        ServerFeatureFlag.BILLING_NEW_UX_ENABLED,
        showsCloudBillingNewUxOnLocal()
          ? true
          : remoteConfig().billing_new_ux_enabled,
      )
    },
    get deploymentEndedCreditBanner() {
      return resolveStrictBooleanFlag(
        ServerFeatureFlag.DEPLOYMENT_ENDED_CREDIT_BANNER,
        remoteConfig().deployment_ended_credit_banner,
      )
    },
    get billingAutoTopUpAtCheckoutEnabled() {
      return resolveStrictBooleanFlag(
        ServerFeatureFlag.BILLING_AUTO_TOP_UP_AT_CHECKOUT_ENABLED,
        remoteConfig().billing_auto_top_up_at_checkout_enabled,
      )
    },
    get billingAddressCorrectionEnabled() {
      return resolveStrictBooleanFlag(
        ServerFeatureFlag.BILLING_ADDRESS_CORRECTION_ENABLED,
        remoteConfig().billing_address_correction_enabled,
      )
    },
    get taxExemptionUploadEnabled() {
      return resolveStrictBooleanFlag(
        ServerFeatureFlag.TAX_EXEMPTION_UPLOAD_ENABLED,
        remoteConfig().tax_exemption_upload_enabled,
      )
    },
    /** Top-up, subscription and billing reads run on the billing SDK on Cloud. */
    get billingSdkRailEnabled() {
      return isCloud
    },
    get unifiedBillingSettingsEnabled() {
      if (!isCloud) return opensLocalBillingHandoff()
      return resolveStrictBooleanFlag(
        ServerFeatureFlag.UNIFIED_BILLING_SETTINGS,
        remoteConfig().unified_billing_settings,
      )
    },
    get autoTopUpTaxNoticeEnabled() {
      return resolveStrictBooleanFlag(
        ServerFeatureFlag.AUTO_TOP_UP_TAX_NOTICE_ENABLED,
        remoteConfig().auto_top_up_tax_notice_enabled,
      )
    },
    get oauthConsentSwitchAccountEnabled() {
      return resolveFlag(
        ServerFeatureFlag.OAUTH_CONSENT_SWITCH_ACCOUNT_ENABLED,
        remoteConfig().oauth_consent_switch_account_enabled,
        false,
      )
    },
    get v1PaymentRecovery() {
      return resolveAuthGatedFlag(
        remoteConfigStore(),
        ServerFeatureFlag.V1_PAYMENT_RECOVERY,
        remoteConfig().v1_payment_recovery,
        remoteConfigStore().cachedV1PaymentRecovery,
      )
    },
    get signupTurnstileMode() {
      return resolveFlag(
        ServerFeatureFlag.SIGNUP_TURNSTILE,
        remoteConfig().signup_turnstile,
        'off',
      )
    },
    get supportsModelTypeTags() {
      return resolveFlag(
        ServerFeatureFlag.SUPPORTS_MODEL_TYPE_TAGS,
        remoteConfig().supports_model_type_tags,
        false,
      )
    },
    get assetsEnabled() {
      const cloudAssets = isCloud ? (remoteConfig().assets ?? true) : undefined
      return resolveFlag('assets', cloudAssets, false)
    },
    get assetManagementEnabled(): boolean {
      return resolveStrictBooleanFlag(
        ServerFeatureFlag.ASSET_MANAGEMENT,
        undefined,
      )
    },
    get assetFoldersEnabled(): boolean {
      return resolveStrictBooleanFlag(
        ServerFeatureFlag.ASSET_FOLDERS,
        undefined,
      )
    },
    get assetSearchEnabled(): boolean {
      return resolveStrictBooleanFlag(ServerFeatureFlag.ASSET_SEARCH, undefined)
    },
    get lineagePanelEnabled() {
      if (!isCloud) return false

      return resolveStrictBooleanFlag(
        ServerFeatureFlag.LINEAGE_PANEL_ENABLED,
        remoteConfig().lineage_panel_enabled,
      )
    },
    get openLatestSavedWorkflowEnabled() {
      if (!isCloud) return false

      return resolveStrictBooleanFlag(
        ServerFeatureFlag.OPEN_LATEST_SAVED_WORKFLOW,
        remoteConfig().open_latest_saved_workflow_enabled,
      )
    },
    get agentCrdtDebugEnabled() {
      return resolveStrictBooleanFlag(
        ServerFeatureFlag.AGENT_CRDT_DEBUG,
        remoteConfig()['Comfy.Agent.CrdtDebug'],
      )
    },
    get agentInAppExperienceEnabled() {
      return resolveWhitelistFlag(
        remoteConfigStore(),
        ServerFeatureFlag.AGENT_IN_APP_EXPERIENCE,
        remoteConfig()['agent-in-app-experience'],
      )
    },
  })

  const featureFlag = <T = unknown>(featurePath: string, defaultValue?: T) =>
    computed(() => api.getServerFeature(featurePath, defaultValue))

  return {
    flags: readonly(flags),
    featureFlag,
  }
}

export function startFeatureFlagTelemetry() {
  const { flags } = useFeatureFlags()

  return watchEffect(() => {
    const evaluations = {
      [ServerFeatureFlag.SUPPORTS_PREVIEW_METADATA]:
        flags.supportsPreviewMetadata,
      [ServerFeatureFlag.MAX_UPLOAD_SIZE]: flags.maxUploadSize,
      [ServerFeatureFlag.MANAGER_SUPPORTS_V4]: flags.supportsManagerV4,
      [ServerFeatureFlag.MODEL_UPLOAD_BUTTON_ENABLED]:
        flags.modelUploadButtonEnabled,
      [ServerFeatureFlag.ASSET_DELETION_ENABLED]: flags.assetDeletionEnabled,
      [ServerFeatureFlag.PRIVATE_MODELS_ENABLED]: flags.privateModelsEnabled,
      [ServerFeatureFlag.ONBOARDING_SURVEY_ENABLED]:
        flags.onboardingSurveyEnabled,
      [ServerFeatureFlag.SIGNED_OUT_REROUTE_ENABLED]:
        flags.signedOutRerouteEnabled,
      [ServerFeatureFlag.PARTNER_NODE_GOVERNANCE_ENABLED]:
        flags.partnerNodeGovernanceEnabled,
      [ServerFeatureFlag.USER_SECRETS_ENABLED]: flags.userSecretsEnabled,
      [ServerFeatureFlag.NODE_REPLACEMENTS]: flags.nodeReplacementsEnabled,
      [ServerFeatureFlag.OPEN_ON_CLOUD_ENABLED]: flags.openOnCloudEnabled,
      [ServerFeatureFlag.OPEN_ON_CLOUD_MODEL_UPLOAD_ENABLED]:
        flags.openOnCloudModelUploadEnabled,
      [ServerFeatureFlag.OPEN_ON_CLOUD_USE_LOCAL_AGENT_ENABLED]:
        flags.openOnCloudUseLocalAgentEnabled,
      [ServerFeatureFlag.NODE_LIBRARY_ESSENTIALS_ENABLED]:
        flags.nodeLibraryEssentialsEnabled,
      [ServerFeatureFlag.COMFYHUB_UPLOAD_ENABLED]: flags.comfyHubUploadEnabled,
      [ServerFeatureFlag.COMFYHUB_PROFILE_GATE_ENABLED]:
        flags.comfyHubProfileGateEnabled,
      [ServerFeatureFlag.CUSTOM_DEPLOYMENTS_EDITOR_ENABLED]:
        flags.customDeploymentsEditorEnabled,
      [ServerFeatureFlag.HOSTED_BILLING_DESTINATION]:
        flags.hostedBillingDestination,
      [ServerFeatureFlag.SHOW_SIGNIN_BUTTON]: flags.showSignInButton,
      [ServerFeatureFlag.SSO_ENABLED]: flags.ssoEnabled,
      [ServerFeatureFlag.WEB_SESSION_LAPSE_RECOVERY_ENABLED]:
        flags.webSessionLapseRecoveryEnabled,
      [ServerFeatureFlag.BILLING_CONTROL_ENABLED]: flags.billingControlEnabled,
      [ServerFeatureFlag.MEMBER_CREDIT_LIMITS_ENABLED]:
        flags.memberCreditLimitsEnabled,
      [ServerFeatureFlag.WORKSPACE_BUDGETS_HARD_CAPS_ENABLED]:
        flags.workspaceBudgetsHardCapsEnabled,
      [ServerFeatureFlag.BILLING_NEW_UX_ENABLED]: flags.billingNewUxEnabled,
      [ServerFeatureFlag.DEPLOYMENT_ENDED_CREDIT_BANNER]:
        flags.deploymentEndedCreditBanner,
      [ServerFeatureFlag.BILLING_AUTO_TOP_UP_AT_CHECKOUT_ENABLED]:
        flags.billingAutoTopUpAtCheckoutEnabled,
      [ServerFeatureFlag.BILLING_ADDRESS_CORRECTION_ENABLED]:
        flags.billingAddressCorrectionEnabled,
      [ServerFeatureFlag.TAX_EXEMPTION_UPLOAD_ENABLED]:
        flags.taxExemptionUploadEnabled,
      [ServerFeatureFlag.UNIFIED_BILLING_SETTINGS]:
        flags.unifiedBillingSettingsEnabled,
      [ServerFeatureFlag.AUTO_TOP_UP_TAX_NOTICE_ENABLED]:
        flags.autoTopUpTaxNoticeEnabled,
      [ServerFeatureFlag.OAUTH_CONSENT_SWITCH_ACCOUNT_ENABLED]:
        flags.oauthConsentSwitchAccountEnabled,
      [ServerFeatureFlag.V1_PAYMENT_RECOVERY]: flags.v1PaymentRecovery,
      [ServerFeatureFlag.SIGNUP_TURNSTILE]: flags.signupTurnstileMode,
      [ServerFeatureFlag.SUPPORTS_MODEL_TYPE_TAGS]: flags.supportsModelTypeTags,
      [ServerFeatureFlag.AGENT_IN_APP_EXPERIENCE]:
        flags.agentInAppExperienceEnabled,
      [ServerFeatureFlag.AGENT_CRDT_DEBUG]: flags.agentCrdtDebugEnabled,
      [ServerFeatureFlag.ASSET_MANAGEMENT]: flags.assetManagementEnabled,
      [ServerFeatureFlag.ASSET_FOLDERS]: flags.assetFoldersEnabled,
      [ServerFeatureFlag.ASSET_SEARCH]: flags.assetSearchEnabled,
      [ServerFeatureFlag.LINEAGE_PANEL_ENABLED]: flags.lineagePanelEnabled,
      [ServerFeatureFlag.OPEN_LATEST_SAVED_WORKFLOW]:
        flags.openLatestSavedWorkflowEnabled,
      assets: flags.assetsEnabled,
    }

    for (const [key, value] of Object.entries(evaluations))
      reportFeatureFlagEvaluation(key, value)
  })
}
