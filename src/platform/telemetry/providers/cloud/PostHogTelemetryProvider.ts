import {
  CHECKOUT_JOURNEY_EVENT_NAME_BY_PHASE,
  getBillingTelemetryEventName,
  getCheckoutJourneyTelemetryEventName,
  getCloudAppBillingTelemetryEventPayload,
  getCloudAppCheckoutJourneyTelemetryEventPayload,
} from '@comfyorg/account-core/billing'
import type {
  BillingTelemetryEvent,
  CheckoutJourneyTelemetryEvent,
} from '@comfyorg/account-core/billing'
import type {
  SsoTelemetryEvent,
  WebSessionTelemetryEvent,
} from '@comfyorg/account-core/telemetry'
import {
  createPostHogBeforeSend,
  createPostHogInviteTokenScrub,
} from '@comfyorg/shared-frontend-utils/piiUtil'
import {
  COMFY_POSTHOG_OPTIONS,
  DEFAULT_POSTHOG_API_HOST,
  redactInviteToken,
} from '@comfyorg/shared-frontend-utils/telemetry'
import type {
  AddCreditsClickMetadata,
  AgentAttachButtonClickedMetadata,
  AgentConsentNotOfferedMetadata,
  AgentConsentOfferExitedMetadata,
  AgentConsentResolvedMetadata,
  AgentConsentShownMetadata,
  AgentCreditTransitionNoticeMetadata,
  AgentCreditUsageExposureMetadata,
  AgentEntryButtonClickedMetadata,
  AgentErrorMetadata,
  AgentFreeUseExposureMetadata,
  AgentFreeUseNoticeMetadata,
  AgentGraphProjectionMetadata,
  AgentPaywallCtaMetadata,
  AgentPaywallShownMetadata,
  AgentMessageSentMetadata,
  ProactiveGreetingEnrolledMetadata,
  ProactiveGreetingTelemetryContext,
  AgentMessageFeedbackMetadata,
  AgentNodeTaggedMetadata,
  AgentOnboardingNotShownMetadata,
  AgentSendGatedMetadata,
  AgentTargetUnavailableMetadata,
  AgentOnboardingStepMetadata,
  AgentPanelClosedMetadata,
  AgentCompareInspectedMetadata,
  AgentCompareMetadata,
  AgentPanelOpenedMetadata,
  NewTabActionMetadata,
  NewTabScreenShownMetadata,
  AgentPanelRenderStalledMetadata,
  AgentRunApprovalAnswerFailedMetadata,
  AgentRunApprovalRecoveryAttemptedMetadata,
  AgentRunApprovalRecoveryOutcomeMetadata,
  AgentRunApprovalRecoverySkippedMetadata,
  AgentRunApprovalResolvedMetadata,
  AgentRunApprovalShownMetadata,
  AgentRunCostEstimateShownMetadata,
  AgentRunModeChangedMetadata,
  AgentSkillSavedMetadata,
  AgentSkillSelectedMetadata,
  AgentStarterPromptClickedMetadata,
  AgentStopClickedMetadata,
  AgentThreadStartedMetadata,
  AgentWorkflowBoundMetadata,
  AgentWorkflowAppliedMetadata,
  AuthErrorMetadata,
  AssetDownloadMetadata,
  AuthMetadata,
  ImageLoadFailureMetadata,
  AgentReplyMediaLoadFailureMetadata,
  UnifiedAuthRefreshMetadata,
  UnifiedAuthRetryMetadata,
  BeginCheckoutMetadata,
  BootstrapCompleteMetadata,
  CustomDeploymentTelemetryEvent,
  ProjectsTelemetryEvent,
  LineageTelemetryEvent,
  DefaultViewSetMetadata,
  EnterLinearMetadata,
  ExecutionErrorMetadata,
  ExecutionSuccessMetadata,
  ExecutionTriggerSource,
  FirstRunScreenDismissedMetadata,
  ShareFlowMetadata,
  ShareLinkOpenedMetadata,
  HelpCenterClosedMetadata,
  HelpCenterOpenedMetadata,
  HelpResourceClickedMetadata,
  InAppSurveyEvent,
  InAppSurveyStage,
  LinkDedupDropMetadata,
  NamedValuesShadowDiffMismatchMetadata,
  NamedValuesShadowDiffSummaryMetadata,
  NodeAddedMetadata,
  NodeSearchMetadata,
  NodeSearchResultMetadata,
  OnboardingTourMetadata,
  OnboardingTourStage,
  SearchQueryMetadata,
  PageViewMetadata,
  PageVisibilityMetadata,
  PaymentRecoveryClickedMetadata,
  BillingAddressCorrectionMetadata,
  BillingAddressReturnedMetadata,
  TaxExemptionStatusMetadata,
  TaxExemptionSubmittedMetadata,
  TaxExemptionUploadFailedMetadata,
  BillingAddressSessionFailedMetadata,
  AutoTopUpSkipRecoveryClickedMetadata,
  AutoTopUpSkipShownMetadata,
  PaymentRecoveryShownMetadata,
  ResubscribeClickMetadata,
  RunButtonProperties,
  RunOnCloudTelemetryEvent,
  SettingChangedMetadata,
  SharedWorkflowRunMetadata,
  ShellLayoutMetadata,
  SubscriptionCancellationMetadata,
  SubscriptionMetadata,
  SubscriptionSuccessMetadata,
  SurveyResponses,
  TabCountMetadata,
  TelemetryEventName,
  TelemetryEventProperties,
  TelemetryProvider,
  TemplateFilterMetadata,
  TemplateLibraryClosedMetadata,
  TemplateLibraryMetadata,
  TemplateMetadata,
  UiButtonClickMetadata,
  VersionUpdateSurfaceResolvedMetadata,
  VersionUpdateSurfaceShownMetadata,
  MessageLifecycleRecordedMetadata,
  WidgetFavoriteToggledMetadata,
  PromptEditorClosedMetadata,
  PromptEditorExposureMetadata,
  PromptEditorOpenedMetadata,
  WorkflowCreatedMetadata,
  WorkflowImportMetadata,
  WorkflowLinkOpenedMetadata,
  WorkflowSavedMetadata,
  WorkspaceInviteFailedMetadata,
  WorkspaceInviteMetadata,
} from '@comfyorg/telemetry/types'
import {
  CANCELLATION_STAGE_EVENTS,
  OnboardingTourEvents,
  TelemetryEvents,
} from '@comfyorg/telemetry/types'
import type { CapturedNetworkRequest, CaptureResult, PostHog } from 'posthog-js'
import { watch } from 'vue'
import type { WatchStopHandle } from 'vue'

import { useCurrentUser } from '@/platform/auth/composables/useCurrentUser'
import { useBillingContext } from '@/platform/billing/composables/useBillingContext'
import { pilotSignupAttribution } from '@/platform/cloud/signedOutPreview/pilotAttribution'
import { useRemoteConfigStore } from '@/platform/remoteConfig/remoteConfigStore'
import type { RemoteConfig } from '@/platform/remoteConfig/types'
import { whenStoresReady } from '@/platform/telemetry/storeReadiness'
import { getAgentPanelOpen } from '@/platform/telemetry/utils/getAgentPanelOpen'
import { getExecutionContext } from '@/platform/telemetry/utils/getExecutionContext'
import { normalizeSurveyResponses } from '@/platform/telemetry/utils/surveyNormalization'

const EXECUTION_EVENT_SOURCE = 'web-sdk'
const MAX_PRE_INIT_QUEUED_EVENTS = 100
const PROACTIVE_GREETING_FLAG = 'agent-proactive-greeting-v1'

function proactiveGreetingProperties(
  context: ProactiveGreetingTelemetryContext,
) {
  return {
    distinct_id: context.user_id,
    $user_id: context.user_id,
    user_id: context.user_id,
    workspace_id: context.workspace_id,
    proactive_greeting_attribution: true,
    $groups: { user_workspace: context.group_key },
    [`$feature/${PROACTIVE_GREETING_FLAG}`]: context.variant,
  }
}

function filterProactiveGreetingExposure(
  event: CaptureResult | null,
): CaptureResult | null {
  if (!event) return null
  if (event.properties.proactive_greeting_attribution !== true)
    delete event.properties[`$feature/${PROACTIVE_GREETING_FLAG}`]
  if (
    (event.event === '$feature_flag_called' ||
      event.event === '$experiment_exposure') &&
    event.properties.$feature_flag === PROACTIVE_GREETING_FLAG &&
    event.properties.proactive_greeting_enrollment !== true
  )
    return null
  return event
}

function redactReplayUrl(
  request: CapturedNetworkRequest,
): CapturedNetworkRequest {
  return {
    ...request,
    name: redactInviteToken(request.name).replace(
      /(\/invites\/)[^/?#]+(?=\/accept)/,
      '$1[redacted]',
    ),
  }
}

const IN_APP_SURVEY_EVENTS: Record<InAppSurveyStage, TelemetryEventName> = {
  shown: TelemetryEvents.IN_APP_SURVEY_SHOWN,
  sent: TelemetryEvents.IN_APP_SURVEY_SENT,
  dismissed: TelemetryEvents.IN_APP_SURVEY_DISMISSED,
}

const DEFAULT_DISABLED_EVENTS = [
  TelemetryEvents.WORKFLOW_OPENED,
  TelemetryEvents.PAGE_VISIBILITY_CHANGED,
  TelemetryEvents.TAB_COUNT_TRACKING,
  TelemetryEvents.NODE_SEARCH,
  TelemetryEvents.NODE_SEARCH_RESULT_SELECTED,
  TelemetryEvents.HELP_CENTER_OPENED,
  TelemetryEvents.HELP_RESOURCE_CLICKED,
  TelemetryEvents.HELP_CENTER_CLOSED,
  TelemetryEvents.WORKFLOW_CREATED,
] as const satisfies TelemetryEventName[]

const TELEMETRY_EVENT_SET = new Set<string>([
  ...Object.values(TelemetryEvents),
  ...Object.values(CHECKOUT_JOURNEY_EVENT_NAME_BY_PHASE),
])

interface QueuedEvent {
  eventName: TelemetryEventName
  properties?: TelemetryEventProperties
}

interface DesktopEntryProps {
  source_app: 'desktop'
  desktop_device_id?: string
}

interface DesktopEntryAttribution {
  props: DesktopEntryProps
  source: 'url' | 'persisted'
}

function stampPlatformAxes(event: CaptureResult | null): CaptureResult | null {
  if (!event) return null
  event.properties.client = window.__comfyDesktop2 ? 'desktop' : 'web'
  event.properties.deployment = 'cloud'
  event.properties.frontend_version = __COMFYUI_FRONTEND_VERSION__
  event.properties.frontend_commit = __COMFYUI_FRONTEND_COMMIT__
  return event
}

function stripRetiredStarterPromptFlag(
  event: CaptureResult | null,
): CaptureResult | null {
  if (!event) return null
  delete event.properties['$feature/agent-starter-prompt-set']
  return event
}

function readDesktopEntryAttribution(
  posthog: PostHog,
): DesktopEntryAttribution | null {
  const params = new URLSearchParams(window.location.search)
  const isDesktopEntry = params.get('utm_source') === 'comfy.desktop'
  if (!isDesktopEntry && posthog.get_property('source_app') !== 'desktop') {
    return null
  }
  const deviceId: unknown = isDesktopEntry
    ? params.get('desktop_device_id')
    : posthog.get_property('desktop_device_id')
  const props: DesktopEntryProps =
    typeof deviceId === 'string' && deviceId
      ? { source_app: 'desktop', desktop_device_id: deviceId }
      : { source_app: 'desktop' }
  return { props, source: isDesktopEntry ? 'url' : 'persisted' }
}

/**
 * PostHog Telemetry Provider - Cloud Build Implementation
 *
 * Sends all telemetry events to PostHog so they can be correlated
 * with session recordings. Follows the same pattern as MixpanelTelemetryProvider.
 *
 * CRITICAL: OSS Build Safety
 * Entire file is tree-shaken away in OSS builds (DISTRIBUTION unset).
 */
export class PostHogTelemetryProvider implements TelemetryProvider {
  private isEnabled = true
  private posthog: PostHog | null = null
  private eventQueue: QueuedEvent[] = []
  private didWarnEventQueueFull = false
  private pendingFirstAuthAt = new Map<string, string>()
  private isInitialized = false
  private proactiveEnrollments = new Set<string>()
  private lastTriggerSource: ExecutionTriggerSource | undefined
  private disabledEvents = new Set<TelemetryEventName>(DEFAULT_DISABLED_EVENTS)
  private desktopEntryAttribution: DesktopEntryAttribution | null = null
  private stopSubscriptionTierWatch: WatchStopHandle | null = null
  private readonly posthogReady: Promise<void>

  constructor() {
    let resolvePosthogReady!: () => void
    this.posthogReady = new Promise((resolve) => {
      resolvePosthogReady = resolve
    })
    const windowConfig = window.__CONFIG__
    const remoteConfigStore = useRemoteConfigStore()
    watch(
      () => remoteConfigStore.config,
      (config) => {
        this.configureDisabledEvents(config)
      },
      { immediate: true },
    )

    const apiKey =
      windowConfig?.posthog_project_token ??
      import.meta.env.VITE_POSTHOG_PROJECT_TOKEN
    if (apiKey) {
      try {
        void import('posthog-js')
          .then(async (posthogModule) => {
            this.posthog = posthogModule.default
            const serverConfig = remoteConfigStore.config.posthog_config ?? {}
            this.posthog.init(apiKey, {
              api_host:
                windowConfig?.posthog_api_host || DEFAULT_POSTHOG_API_HOST,
              ...COMFY_POSTHOG_OPTIONS,
              debug: import.meta.env.VITE_POSTHOG_DEBUG === 'true',
              ...serverConfig,
              // cookie_domain omitted: posthog-js sets a first-party cross-subdomain cookie
              // automatically when persistence includes 'cookie' (the default).
              // Explicit override interacts badly with posthog-js#3578 where reset() fails
              // to clear localStorage on other subdomains, causing identity bleed on logout.
              session_recording: {
                ...serverConfig.session_recording,
                recordBody: false,
                maskCapturedNetworkRequestFn: redactReplayUrl,
              },
              before_send: [
                stampPlatformAxes,
                stripRetiredStarterPromptFlag,
                filterProactiveGreetingExposure,
                createPostHogBeforeSend(),
                createPostHogInviteTokenScrub(),
              ],
            })
            this.isInitialized = true
            this.desktopEntryAttribution = readDesktopEntryAttribution(
              this.posthog,
            )
            this.registerDesktopEntryProps()
            this.flushEventQueue()
            resolvePosthogReady()

            await whenStoresReady()
            const currentUser = useCurrentUser()
            currentUser.onUserResolved((user) => {
              if (this.posthog && user.id) {
                this.posthog.identify(user.id)
                this.setDesktopEntryPersonProperties()
                this.setSubscriptionProperties()
              }
            })
            // Anchored to session state rather than the logout button so it
            // also covers token revocation, account deletion, and cross-tab
            // sign-out (browserLocalPersistence). A logout that lands during
            // the posthog-js dynamic-import window will not be observed here:
            // events buffered pre-init are intentionally NOT queue-cleared on
            // logout, which leaves a narrow race where a logout + different
            // login both inside the import window would flush pre-init events
            // under the new identity. Accepted as a known edge — re-adding
            // pre-init logout handling would defeat the simplification.
            currentUser.onUserLogout(() => {
              this.posthog?.reset(true)
              this.registerDesktopEntryProps()
            })
          })
          .catch((error) => {
            console.error('Failed to load PostHog:', error)
            this.isEnabled = false
            resolvePosthogReady()
          })
      } catch (error) {
        console.error('Failed to initialize PostHog:', error)
        this.isEnabled = false
        resolvePosthogReady()
      }
    } else {
      console.warn('PostHog API key not provided in runtime config')
      this.isEnabled = false
      resolvePosthogReady()
    }
  }

  private flushEventQueue(): void {
    if (!this.isInitialized || !this.posthog) return

    this.flushPendingFirstAuthAt()

    while (this.eventQueue.length > 0) {
      const event = this.eventQueue.shift()!
      try {
        this.posthog.capture(event.eventName, event.properties || {})
      } catch (error) {
        console.error('Failed to track queued PostHog event:', error)
      }
    }
  }

  private enqueueEvent(event: QueuedEvent): boolean {
    if (this.eventQueue.length >= MAX_PRE_INIT_QUEUED_EVENTS) {
      if (!this.didWarnEventQueueFull) {
        console.warn(
          'PostHog pre-initialization event queue is full; dropping events',
        )
        this.didWarnEventQueueFull = true
      }
      return false
    }

    this.eventQueue.push(event)
    return true
  }

  private flushPendingFirstAuthAt(): void {
    for (const [userId, firstAuthAt] of this.pendingFirstAuthAt) {
      this.setFirstAuthAt(userId, firstAuthAt)
    }
    this.pendingFirstAuthAt.clear()
  }

  private setFirstAuthAt(
    userId: string,
    firstAuthAt = new Date().toISOString(),
  ): void {
    if (!this.isEnabled) return

    if (this.isInitialized && this.posthog) {
      try {
        this.posthog.identify(userId, undefined, {
          first_auth_at: firstAuthAt,
        })
      } catch (error) {
        console.error('Failed to set PostHog first auth timestamp:', error)
      }
      return
    }

    if (!this.pendingFirstAuthAt.has(userId)) {
      this.pendingFirstAuthAt.set(userId, firstAuthAt)
    }
  }

  private trackEvent(
    eventName: TelemetryEventName,
    properties?: TelemetryEventProperties,
  ): void {
    if (!this.isEnabled) return
    if (this.disabledEvents.has(eventName)) return

    const event: QueuedEvent = { eventName, properties }

    if (this.isInitialized && this.posthog) {
      try {
        this.posthog.capture(eventName, properties || {})
      } catch (error) {
        console.error('Failed to track PostHog event:', error)
      }
    } else {
      this.enqueueEvent(event)
    }
  }

  private captureRaw(
    eventName: TelemetryEventName,
    properties?: Record<string, unknown>,
  ): boolean {
    if (!this.isEnabled) return false
    if (this.disabledEvents.has(eventName)) return false

    if (this.isInitialized && this.posthog) {
      try {
        return this.posthog.capture(eventName, properties || {}) !== undefined
      } catch (error) {
        console.error('Failed to track PostHog event:', error)
        return false
      }
    } else {
      return this.enqueueEvent({ eventName, properties })
    }
  }

  private configureDisabledEvents(
    config: Pick<RemoteConfig, 'telemetry_disabled_events'> | null | undefined,
  ): void {
    const disabledSource =
      config?.telemetry_disabled_events ?? DEFAULT_DISABLED_EVENTS

    this.disabledEvents = this.buildEventSet(disabledSource)
  }

  private buildEventSet(
    values: readonly TelemetryEventName[],
  ): Set<TelemetryEventName> {
    return new Set(
      values.filter((value) => {
        const isValid = TELEMETRY_EVENT_SET.has(value)
        if (!isValid && import.meta.env.DEV) {
          console.warn(
            `Unknown telemetry event name in disabled list: ${value}`,
          )
        }
        return isValid
      }),
    )
  }

  private registerDesktopEntryProps(): void {
    if (!this.posthog || !this.desktopEntryAttribution) return
    const { props } = this.desktopEntryAttribution
    try {
      if (!props.desktop_device_id) {
        this.posthog.unregister('desktop_device_id')
      }
      this.posthog.register(props)
    } catch (error) {
      console.error('Failed to register desktop entry props:', error)
    }
  }

  // Persisted onto the person so backend-fired billing events inherit
  // desktop_device_id via person-on-events at ingest.
  private setDesktopEntryPersonProperties(): void {
    if (!this.posthog || this.desktopEntryAttribution?.source !== 'url') return
    const now = new Date().toISOString()
    try {
      this.posthog.people.set({
        ...this.desktopEntryAttribution.props,
        last_seen_via_desktop: now,
      })
      this.posthog.people.set_once({ first_seen_via_desktop: now })
    } catch (error) {
      console.error('Failed to set desktop entry person properties:', error)
    }
  }

  private setSubscriptionProperties(): void {
    if (this.stopSubscriptionTierWatch) return
    const { tier } = useBillingContext()
    this.stopSubscriptionTierWatch = watch(
      tier,
      (value) => {
        if (value && this.posthog) {
          this.posthog.people.set({ subscription_tier: value })
        }
      },
      { immediate: true },
    )
  }

  trackSignupOpened(): void {
    this.trackEvent(TelemetryEvents.USER_SIGN_UP_OPENED)
  }

  trackAuth(metadata: AuthMetadata): void {
    if (metadata.is_new_user && metadata.user_id) {
      this.setFirstAuthAt(metadata.user_id)
    }
    this.trackEvent(TelemetryEvents.USER_AUTH_COMPLETED, {
      ...metadata,
      ...pilotSignupAttribution(window.location),
    })
  }

  trackAuthFailed(metadata: AuthErrorMetadata): void {
    this.trackEvent(TelemetryEvents.USER_AUTH_FAILED, metadata)
  }

  trackUnifiedAuthRetry(metadata: UnifiedAuthRetryMetadata): void {
    this.trackEvent(
      metadata.outcome === 'succeeded'
        ? TelemetryEvents.UNIFIED_AUTH_RETRY_SUCCEEDED
        : TelemetryEvents.UNIFIED_AUTH_RETRY_FAILED,
      metadata,
    )
  }

  trackUnifiedAuthRefresh(metadata: UnifiedAuthRefreshMetadata): void {
    this.trackEvent(
      metadata.outcome === 'succeeded'
        ? TelemetryEvents.UNIFIED_AUTH_REFRESH_SUCCEEDED
        : TelemetryEvents.UNIFIED_AUTH_REFRESH_FAILED,
      metadata,
    )
  }

  trackWebSessionEvent(event: WebSessionTelemetryEvent): void {
    this.trackEvent(event.name, event.properties)
  }

  trackSsoEvent(event: SsoTelemetryEvent): void {
    this.trackEvent(event.name, event.properties)
  }

  trackAgentReplyMediaLoadFailed(
    metadata: AgentReplyMediaLoadFailureMetadata,
  ): void {
    this.trackEvent(TelemetryEvents.AGENT_REPLY_MEDIA_LOAD_FAILED, metadata)
  }

  trackImageLoadFailed(metadata: ImageLoadFailureMetadata): void {
    this.trackEvent(TelemetryEvents.IMAGE_LOAD_FAILED, metadata)
  }

  trackAssetDownload(metadata: AssetDownloadMetadata): void {
    this.trackEvent(
      metadata.outcome === 'completed'
        ? TelemetryEvents.ASSET_DOWNLOAD_COMPLETED
        : TelemetryEvents.ASSET_DOWNLOAD_FAILED,
      metadata,
    )
  }

  trackBootstrapComplete(metadata: BootstrapCompleteMetadata): void {
    this.trackEvent(TelemetryEvents.BOOTSTRAP_COMPLETE, metadata)
  }

  trackUserLoggedIn(): void {
    this.trackEvent(TelemetryEvents.USER_LOGGED_IN)
  }

  trackSubscription(
    event: 'modal_opened' | 'subscribe_clicked',
    metadata?: SubscriptionMetadata,
  ): void {
    const eventName =
      event === 'modal_opened'
        ? TelemetryEvents.SUBSCRIPTION_REQUIRED_MODAL_OPENED
        : TelemetryEvents.SUBSCRIBE_NOW_BUTTON_CLICKED

    this.trackEvent(eventName, metadata)
  }

  trackAddApiCreditButtonClicked(metadata?: AddCreditsClickMetadata): void {
    this.trackEvent(TelemetryEvents.ADD_API_CREDIT_BUTTON_CLICKED, metadata)
  }

  trackBeginCheckout(metadata: BeginCheckoutMetadata): void {
    this.trackEvent(TelemetryEvents.BEGIN_CHECKOUT, metadata)
  }

  trackMonthlySubscriptionSucceeded(
    metadata?: SubscriptionSuccessMetadata,
  ): void {
    this.trackEvent(TelemetryEvents.MONTHLY_SUBSCRIPTION_SUCCEEDED, metadata)
  }

  trackMonthlySubscriptionCancelled(): void {
    this.trackEvent(TelemetryEvents.MONTHLY_SUBSCRIPTION_CANCELLED)
  }

  trackSubscriptionCancellation(
    event: 'flow_opened' | 'confirmed' | 'abandoned' | 'failed',
    metadata?: SubscriptionCancellationMetadata,
  ): void {
    this.trackEvent(CANCELLATION_STAGE_EVENTS[event], metadata)
  }

  trackResubscribeClicked(metadata: ResubscribeClickMetadata): void {
    this.trackEvent(TelemetryEvents.RESUBSCRIBE_BUTTON_CLICKED, metadata)
  }

  trackPaymentRecoveryShown(metadata: PaymentRecoveryShownMetadata): void {
    this.trackEvent(TelemetryEvents.PAYMENT_RECOVERY_SHOWN, metadata)
  }

  trackPaymentRecoveryClicked(metadata: PaymentRecoveryClickedMetadata): void {
    this.trackEvent(TelemetryEvents.PAYMENT_RECOVERY_CLICKED, metadata)
  }

  trackBillingAddressCorrectionShown(
    metadata: BillingAddressCorrectionMetadata,
  ): void {
    this.trackEvent(TelemetryEvents.BILLING_ADDRESS_CORRECTION_SHOWN, metadata)
  }

  trackBillingAddressCorrectionClicked(
    metadata: BillingAddressCorrectionMetadata,
  ): void {
    this.trackEvent(
      TelemetryEvents.BILLING_ADDRESS_CORRECTION_CLICKED,
      metadata,
    )
  }

  trackBillingAddressCorrectionSessionFailed(
    metadata: BillingAddressSessionFailedMetadata,
  ): void {
    this.trackEvent(
      TelemetryEvents.BILLING_ADDRESS_CORRECTION_SESSION_FAILED,
      metadata,
    )
  }

  trackBillingAddressCorrectionReturned(
    metadata: BillingAddressReturnedMetadata,
  ): void {
    this.trackEvent(
      TelemetryEvents.BILLING_ADDRESS_CORRECTION_RETURNED,
      metadata,
    )
  }

  trackTaxExemptionViewed(metadata: TaxExemptionStatusMetadata): void {
    this.trackEvent(TelemetryEvents.TAX_EXEMPTION_VIEWED, metadata)
  }

  trackTaxExemptionUploadOpened(metadata: TaxExemptionStatusMetadata): void {
    this.trackEvent(TelemetryEvents.TAX_EXEMPTION_UPLOAD_OPENED, metadata)
  }

  trackTaxExemptionSubmitted(metadata: TaxExemptionSubmittedMetadata): void {
    this.trackEvent(TelemetryEvents.TAX_EXEMPTION_SUBMITTED, metadata)
  }

  trackTaxExemptionUploadFailed(
    metadata: TaxExemptionUploadFailedMetadata,
  ): void {
    this.trackEvent(TelemetryEvents.TAX_EXEMPTION_UPLOAD_FAILED, metadata)
  }

  trackAutoTopUpSkipShown(metadata: AutoTopUpSkipShownMetadata): void {
    this.trackEvent(TelemetryEvents.AUTO_TOP_UP_SKIP_SHOWN, metadata)
  }

  trackAutoTopUpSkipRecoveryClicked(
    metadata: AutoTopUpSkipRecoveryClickedMetadata,
  ): void {
    this.trackEvent(TelemetryEvents.AUTO_TOP_UP_SKIP_RECOVERY_CLICKED, metadata)
  }

  trackApiCreditTopupButtonPurchaseClicked(amount: number): void {
    this.trackEvent(TelemetryEvents.API_CREDIT_TOPUP_BUTTON_PURCHASE_CLICKED, {
      credit_amount: amount,
    })
  }

  trackApiCreditTopupSucceeded(): void {
    this.trackEvent(TelemetryEvents.API_CREDIT_TOPUP_SUCCEEDED)
  }

  trackWorkspaceInviteSent(metadata: WorkspaceInviteMetadata): void {
    this.trackEvent(TelemetryEvents.WORKSPACE_INVITE_SENT, metadata)
  }

  trackWorkspaceInviteFailed(metadata: WorkspaceInviteFailedMetadata): void {
    this.trackEvent(TelemetryEvents.WORKSPACE_INVITE_FAILED, metadata)
  }

  trackBillingEvent(event: BillingTelemetryEvent): void {
    this.trackEvent(
      getBillingTelemetryEventName(event),
      getCloudAppBillingTelemetryEventPayload(event),
    )
  }

  trackCheckoutJourneyEvent(event: CheckoutJourneyTelemetryEvent): void {
    const name = getCheckoutJourneyTelemetryEventName(event)
    const payload = getCloudAppCheckoutJourneyTelemetryEventPayload(event)
    if (event.phase === 'abandoned' && event.exit === 'page_exit') {
      this.captureOnTeardown(name, payload)
      return
    }
    this.trackEvent(name, payload)
  }

  trackAgentPaywallShown(metadata: AgentPaywallShownMetadata): void {
    this.trackEvent(TelemetryEvents.AGENT_PAYWALL_SHOWN, metadata)
  }

  trackAgentPaywallCtaClicked(metadata: AgentPaywallCtaMetadata): void {
    this.trackEvent(TelemetryEvents.AGENT_PAYWALL_CTA_CLICKED, metadata)
  }

  trackAgentCreditTransitionNotice(
    metadata: AgentCreditTransitionNoticeMetadata,
  ): void {
    this.trackEvent(TelemetryEvents.AGENT_CREDIT_TRANSITION_NOTICE, metadata)
  }

  trackRunButton(properties: RunButtonProperties): void {
    this.lastTriggerSource = properties.trigger_source
    this.trackEvent(TelemetryEvents.RUN_BUTTON_CLICKED, properties)
  }

  trackOnboardingTour(
    stage: OnboardingTourStage,
    metadata: OnboardingTourMetadata,
  ): void {
    this.trackEvent(OnboardingTourEvents[stage], metadata)
  }

  trackSurvey(
    stage: 'opened' | 'submitted',
    responses?: SurveyResponses,
  ): void {
    const eventName =
      stage === 'opened'
        ? TelemetryEvents.USER_SURVEY_OPENED
        : TelemetryEvents.USER_SURVEY_SUBMITTED

    const normalizedResponses = responses
      ? normalizeSurveyResponses(responses)
      : undefined

    this.trackEvent(eventName, normalizedResponses)

    if (
      stage === 'submitted' &&
      normalizedResponses &&
      this.posthog &&
      this.isEnabled &&
      !this.disabledEvents.has(TelemetryEvents.USER_SURVEY_SUBMITTED)
    ) {
      try {
        this.posthog.people.set(normalizedResponses)
      } catch (error) {
        console.error('Failed to set PostHog user properties:', error)
      }
    }
  }

  trackInAppSurvey(
    stage: InAppSurveyStage,
    { surveyId, responses = {}, properties = {} }: InAppSurveyEvent,
  ): void {
    const responseProperties = Object.fromEntries(
      Object.entries(responses).map(([questionId, answer]) => [
        `$survey_response_${questionId}`,
        answer,
      ]),
    )
    this.captureRaw(IN_APP_SURVEY_EVENTS[stage], {
      ...properties,
      ...responseProperties,
      $survey_id: surveyId,
    })
  }

  trackEmailVerification(stage: 'opened' | 'requested' | 'completed'): void {
    let eventName: TelemetryEventName

    switch (stage) {
      case 'opened':
        eventName = TelemetryEvents.USER_EMAIL_VERIFY_OPENED
        break
      case 'requested':
        eventName = TelemetryEvents.USER_EMAIL_VERIFY_REQUESTED
        break
      case 'completed':
        eventName = TelemetryEvents.USER_EMAIL_VERIFY_COMPLETED
        break
    }

    this.trackEvent(eventName)
  }

  trackTemplate(metadata: TemplateMetadata): void {
    this.trackEvent(TelemetryEvents.TEMPLATE_WORKFLOW_OPENED, metadata)
  }

  trackTemplateLibraryOpened(metadata: TemplateLibraryMetadata): void {
    this.trackEvent(TelemetryEvents.TEMPLATE_LIBRARY_OPENED, metadata)
  }

  trackTemplateLibraryClosed(metadata: TemplateLibraryClosedMetadata): void {
    this.trackEvent(TelemetryEvents.TEMPLATE_LIBRARY_CLOSED, metadata)
  }

  trackWorkflowImported(metadata: WorkflowImportMetadata): void {
    this.trackEvent(TelemetryEvents.WORKFLOW_IMPORTED, metadata)
  }

  trackWorkflowOpened(metadata: WorkflowImportMetadata): void {
    this.trackEvent(TelemetryEvents.WORKFLOW_OPENED, metadata)
  }

  trackWorkflowLinkOpened(metadata: WorkflowLinkOpenedMetadata): void {
    this.trackEvent(TelemetryEvents.WORKFLOW_LINK_OPENED, metadata)
  }

  trackWorkflowSaved(metadata: WorkflowSavedMetadata): void {
    this.trackEvent(TelemetryEvents.WORKFLOW_SAVED, metadata)
  }

  trackDefaultViewSet(metadata: DefaultViewSetMetadata): void {
    this.trackEvent(TelemetryEvents.DEFAULT_VIEW_SET, metadata)
  }

  trackEnterLinear(metadata: EnterLinearMetadata): void {
    this.trackEvent(TelemetryEvents.ENTER_LINEAR_MODE, metadata)
  }

  trackShareFlow(metadata: ShareFlowMetadata): void {
    this.trackEvent(TelemetryEvents.SHARE_FLOW, metadata)
  }

  trackShareLinkOpened(metadata: ShareLinkOpenedMetadata): void {
    this.trackEvent(TelemetryEvents.SHARE_LINK_OPENED, metadata)
  }

  trackPageVisibilityChanged(metadata: PageVisibilityMetadata): void {
    this.trackEvent(TelemetryEvents.PAGE_VISIBILITY_CHANGED, metadata)
  }

  trackTabCount(metadata: TabCountMetadata): void {
    this.trackEvent(TelemetryEvents.TAB_COUNT_TRACKING, metadata)
  }

  trackShellLayout(metadata: ShellLayoutMetadata): void {
    this.trackEvent(TelemetryEvents.SHELL_LAYOUT, metadata)
  }

  trackNodeSearch(metadata: NodeSearchMetadata): void {
    this.trackEvent(TelemetryEvents.NODE_SEARCH, metadata)
  }

  trackNodeSearchResultSelected(metadata: NodeSearchResultMetadata): void {
    this.trackEvent(TelemetryEvents.NODE_SEARCH_RESULT_SELECTED, metadata)
  }

  trackSearchQuery(metadata: SearchQueryMetadata): void {
    this.trackEvent(TelemetryEvents.SEARCH_QUERY, metadata)
  }

  trackNodeAdded(metadata: NodeAddedMetadata): void {
    this.trackEvent(TelemetryEvents.NODE_ADDED, metadata)
  }

  trackTemplateFilterChanged(metadata: TemplateFilterMetadata): void {
    this.trackEvent(TelemetryEvents.TEMPLATE_FILTER_CHANGED, metadata)
  }

  trackHelpCenterOpened(metadata: HelpCenterOpenedMetadata): void {
    this.trackEvent(TelemetryEvents.HELP_CENTER_OPENED, metadata)
  }

  trackHelpResourceClicked(metadata: HelpResourceClickedMetadata): void {
    this.trackEvent(TelemetryEvents.HELP_RESOURCE_CLICKED, metadata)
  }

  trackHelpCenterClosed(metadata: HelpCenterClosedMetadata): void {
    this.trackEvent(TelemetryEvents.HELP_CENTER_CLOSED, metadata)
  }

  trackWorkflowCreated(metadata: WorkflowCreatedMetadata): void {
    this.trackEvent(TelemetryEvents.WORKFLOW_CREATED, metadata)
  }

  trackSharedWorkflowRun(metadata: SharedWorkflowRunMetadata): void {
    this.trackEvent(TelemetryEvents.SHARED_WORKFLOW_RUN, metadata)
  }

  trackWorkflowExecution(): void {
    this.captureRaw(TelemetryEvents.EXECUTION_START, {
      ...getExecutionContext(),
      trigger_source: this.lastTriggerSource ?? 'unknown',
      // Sampled here rather than carried from the click: no successful run
      // path puts an asynchronous boundary between the two calls, so a carried
      // value could only differ from this read on a click that never executed
      // — and there it would linger and attach a stale panel state to an
      // unrelated later run.
      agent_panel_open: getAgentPanelOpen(),
      event_source: EXECUTION_EVENT_SOURCE,
    })
    this.lastTriggerSource = undefined
  }

  trackExecutionError(metadata: ExecutionErrorMetadata): void {
    this.captureRaw(TelemetryEvents.EXECUTION_ERROR, {
      ...metadata,
      event_source: EXECUTION_EVENT_SOURCE,
    })
  }

  trackExecutionSuccess(metadata: ExecutionSuccessMetadata): void {
    this.captureRaw(TelemetryEvents.EXECUTION_SUCCESS, {
      ...metadata,
      event_source: EXECUTION_EVENT_SOURCE,
    })
  }

  trackSettingChanged(metadata: SettingChangedMetadata): void {
    this.trackEvent(TelemetryEvents.SETTING_CHANGED, metadata)
  }

  trackUiButtonClicked(metadata: UiButtonClickMetadata): void {
    this.trackEvent(TelemetryEvents.UI_BUTTON_CLICKED, metadata)
  }

  trackRunOnCloudEvent(event: RunOnCloudTelemetryEvent): void {
    this.trackEvent(event.name, event.properties)
  }

  trackCustomDeploymentEvent(event: CustomDeploymentTelemetryEvent): void {
    this.trackEvent(event.name, event.properties)
  }

  trackProjectsEvent(event: ProjectsTelemetryEvent): void {
    this.trackEvent(event.name, event.properties)
  }

  trackLineageEvent(event: LineageTelemetryEvent): void {
    this.trackEvent(event.name, event.properties)
  }

  trackAgentMessageFeedback(metadata: AgentMessageFeedbackMetadata): void {
    this.trackEvent(TelemetryEvents.AGENT_MESSAGE_FEEDBACK, metadata)
  }

  trackAgentCompareShown(metadata: AgentCompareMetadata): void {
    this.trackEvent(TelemetryEvents.AGENT_COMPARE_SHOWN, metadata)
  }

  trackAgentCompareDragged(metadata: AgentCompareMetadata): void {
    this.trackEvent(TelemetryEvents.AGENT_COMPARE_DRAGGED, metadata)
  }

  trackAgentCompareInspected(metadata: AgentCompareInspectedMetadata): void {
    this.trackEvent(TelemetryEvents.AGENT_COMPARE_INSPECTED, metadata)
  }

  trackAgentPanelOpened(metadata: AgentPanelOpenedMetadata): void {
    this.trackEvent(TelemetryEvents.AGENT_PANEL_OPENED, metadata)
  }

  trackNewTabScreenShown(metadata: NewTabScreenShownMetadata): void {
    this.trackEvent(TelemetryEvents.NEW_TAB_SCREEN_SHOWN, metadata)
  }

  trackNewTabAction(metadata: NewTabActionMetadata): void {
    this.trackEvent(TelemetryEvents.NEW_TAB_ACTION, metadata)
  }

  trackAgentPanelRenderStalled(
    metadata: AgentPanelRenderStalledMetadata,
  ): void {
    this.trackEvent(TelemetryEvents.AGENT_PANEL_RENDER_STALLED, metadata)
  }

  trackAgentPanelClosed(metadata: AgentPanelClosedMetadata): void {
    if (metadata.source === 'pagehide') {
      this.captureOnTeardown(TelemetryEvents.AGENT_PANEL_CLOSED, metadata)
      return
    }
    this.trackEvent(TelemetryEvents.AGENT_PANEL_CLOSED, metadata)
  }

  /**
   * A normal `capture()` batches for its next flush, which a pagehide-time
   * event may never see - the tab can be gone before that timer runs. Forces
   * an immediate `sendBeacon` send instead, the one transport browsers keep
   * alive past teardown. Does not queue for later: if PostHog has not loaded
   * yet, the page may already be gone before it does.
   */
  private captureOnTeardown(
    eventName: TelemetryEventName,
    properties: TelemetryEventProperties,
  ): void {
    if (!this.isEnabled) return
    if (this.disabledEvents.has(eventName)) return
    if (!this.isInitialized || !this.posthog) return

    try {
      this.posthog.capture(eventName, properties, {
        transport: 'sendBeacon',
        send_instantly: true,
      })
    } catch (error) {
      console.error('Failed to track PostHog teardown event:', error)
    }
  }

  trackAgentEntryButtonClicked(
    metadata: AgentEntryButtonClickedMetadata,
  ): void {
    this.trackEvent(TelemetryEvents.AGENT_ENTRY_BUTTON_CLICKED, metadata)
  }

  trackAgentCloseButtonClicked(): void {
    this.trackEvent(TelemetryEvents.AGENT_CLOSE_BUTTON_CLICKED, {})
  }

  trackAgentConsentShown(metadata: AgentConsentShownMetadata): void {
    this.trackEvent(TelemetryEvents.AGENT_CONSENT_SHOWN, metadata)
  }

  trackAgentConsentResolved(metadata: AgentConsentResolvedMetadata): void {
    this.trackEvent(TelemetryEvents.AGENT_CONSENT_RESOLVED, metadata)
  }

  trackAgentOnboardingShown(): void {
    this.trackEvent(TelemetryEvents.AGENT_ONBOARDING_SHOWN, {})
  }

  trackAgentOnboardingStep(metadata: AgentOnboardingStepMetadata): void {
    this.trackEvent(TelemetryEvents.AGENT_ONBOARDING_STEP, metadata)
  }

  trackAgentMessageSent(metadata: AgentMessageSentMetadata): void {
    const { proactive_greeting: context, ...properties } = metadata
    this.trackEvent(TelemetryEvents.AGENT_MESSAGE_SENT, {
      ...properties,
      ...(context && proactiveGreetingProperties(context)),
    })
  }

  async trackProactiveGreetingEnrolled(
    metadata: ProactiveGreetingEnrolledMetadata,
    signal?: AbortSignal,
  ): Promise<boolean> {
    await this.posthogReady
    if (
      signal?.aborted ||
      !this.isEnabled ||
      !this.isInitialized ||
      !this.posthog ||
      this.posthog.has_opted_out_capturing() ||
      this.disabledEvents.has(TelemetryEvents.EXPERIMENT_EXPOSURE)
    )
      return false
    const enrollment = JSON.stringify([metadata.group_key, metadata.variant])
    if (this.proactiveEnrollments.has(enrollment)) return true
    const accepted = this.captureRaw(TelemetryEvents.EXPERIMENT_EXPOSURE, {
      ...proactiveGreetingProperties(metadata),
      $feature_flag: PROACTIVE_GREETING_FLAG,
      $feature_flag_response: metadata.variant,
      proactive_greeting_enrollment: true,
      canvas_state: metadata.canvas_state,
      ...(metadata.copy_locale && { copy_locale: metadata.copy_locale }),
    })
    if (accepted) this.proactiveEnrollments.add(enrollment)
    return accepted
  }

  trackAgentStarterPromptClicked(
    metadata: AgentStarterPromptClickedMetadata,
  ): void {
    this.trackEvent(TelemetryEvents.AGENT_STARTER_PROMPT_CLICKED, metadata)
  }

  trackAgentFreeUseNotice(metadata: AgentFreeUseNoticeMetadata): void {
    this.trackEvent(TelemetryEvents.AGENT_FREE_USE_NOTICE, metadata)
  }

  trackAgentFreeUseExposure(metadata: AgentFreeUseExposureMetadata): void {
    this.trackEvent(TelemetryEvents.AGENT_FREE_USE_EXPOSURE, metadata)
  }

  trackAgentCreditUsageExposure(
    metadata: AgentCreditUsageExposureMetadata,
  ): void {
    this.trackEvent(TelemetryEvents.AGENT_CREDIT_USAGE_EXPOSURE, metadata)
  }

  trackAgentNodeTagged(metadata: AgentNodeTaggedMetadata): void {
    this.trackEvent(TelemetryEvents.AGENT_NODE_TAGGED, metadata)
  }

  trackAgentSkillSelected(metadata: AgentSkillSelectedMetadata): void {
    this.trackEvent(TelemetryEvents.AGENT_SKILL_SELECTED, metadata)
  }

  trackAgentSkillSaved(metadata: AgentSkillSavedMetadata): void {
    this.trackEvent(TelemetryEvents.AGENT_SKILL_SAVED, metadata)
  }

  trackAgentAttachButtonClicked(
    metadata: AgentAttachButtonClickedMetadata,
  ): void {
    this.trackEvent(TelemetryEvents.AGENT_ATTACH_BUTTON_CLICKED, metadata)
  }

  trackAgentWorkflowApplied(metadata: AgentWorkflowAppliedMetadata): void {
    this.trackEvent(TelemetryEvents.AGENT_WORKFLOW_APPLIED, metadata)
  }

  trackAgentGraphProjection(metadata: AgentGraphProjectionMetadata): void {
    this.trackEvent(TelemetryEvents.AGENT_GRAPH_PROJECTION, metadata)
  }

  trackAgentError(metadata: AgentErrorMetadata): void {
    this.trackEvent(TelemetryEvents.AGENT_ERROR, metadata)
  }

  trackAgentStopClicked(metadata: AgentStopClickedMetadata): void {
    this.trackEvent(TelemetryEvents.AGENT_STOP_CLICKED, metadata)
  }

  trackAgentWorkflowBound(metadata: AgentWorkflowBoundMetadata): void {
    this.trackEvent(TelemetryEvents.AGENT_WORKFLOW_BOUND, metadata)
  }

  trackAgentTargetUnavailable(metadata: AgentTargetUnavailableMetadata): void {
    this.trackEvent(TelemetryEvents.AGENT_TARGET_UNAVAILABLE, metadata)
  }

  trackAgentRunApprovalShown(metadata: AgentRunApprovalShownMetadata): void {
    this.trackEvent(TelemetryEvents.AGENT_RUN_APPROVAL_SHOWN, metadata)
  }

  trackAgentRunCostEstimateShown(
    metadata: AgentRunCostEstimateShownMetadata,
  ): void {
    this.trackEvent(TelemetryEvents.AGENT_RUN_COST_ESTIMATE_SHOWN, metadata)
  }

  trackAgentRunApprovalResolved(
    metadata: AgentRunApprovalResolvedMetadata,
  ): void {
    this.trackEvent(TelemetryEvents.AGENT_RUN_APPROVAL_RESOLVED, metadata)
  }

  trackAgentRunApprovalAnswerFailed(
    metadata: AgentRunApprovalAnswerFailedMetadata,
  ): void {
    this.trackEvent(TelemetryEvents.AGENT_RUN_APPROVAL_ANSWER_FAILED, metadata)
  }

  trackAgentRunApprovalRecoveryAttempted(
    metadata: AgentRunApprovalRecoveryAttemptedMetadata,
  ): void {
    this.trackEvent(
      TelemetryEvents.AGENT_RUN_APPROVAL_RECOVERY_ATTEMPTED,
      metadata,
    )
  }

  trackAgentRunApprovalRecoveryOutcome(
    metadata: AgentRunApprovalRecoveryOutcomeMetadata,
  ): void {
    this.trackEvent(
      TelemetryEvents.AGENT_RUN_APPROVAL_RECOVERY_OUTCOME,
      metadata,
    )
  }

  // fallow-ignore-next-line unused-class-member
  trackAgentRunApprovalRecoverySkipped(
    metadata: AgentRunApprovalRecoverySkippedMetadata,
  ): void {
    this.trackEvent(
      TelemetryEvents.AGENT_RUN_APPROVAL_RECOVERY_SKIPPED,
      metadata,
    )
  }

  trackAgentRunModeChanged(metadata: AgentRunModeChangedMetadata): void {
    this.trackEvent(TelemetryEvents.AGENT_RUN_MODE_CHANGED, metadata)
  }

  trackAgentThreadStarted(metadata: AgentThreadStartedMetadata): void {
    this.trackEvent(TelemetryEvents.AGENT_THREAD_STARTED, metadata)
  }

  trackAgentConsentNotOffered(metadata: AgentConsentNotOfferedMetadata): void {
    this.trackEvent(TelemetryEvents.AGENT_CONSENT_NOT_OFFERED, metadata)
  }

  trackAgentConsentOfferExited(
    metadata: AgentConsentOfferExitedMetadata,
  ): void {
    this.trackEvent(TelemetryEvents.AGENT_CONSENT_OFFER_EXITED, metadata)
  }

  trackAgentOnboardingNotShown(
    metadata: AgentOnboardingNotShownMetadata,
  ): void {
    this.trackEvent(TelemetryEvents.AGENT_ONBOARDING_NOT_SHOWN, metadata)
  }

  trackFirstRunScreenDismissed(
    metadata: FirstRunScreenDismissedMetadata,
  ): void {
    this.trackEvent(TelemetryEvents.FIRST_RUN_SCREEN_DISMISSED, metadata)
  }

  trackAgentSendGated(metadata: AgentSendGatedMetadata): void {
    this.trackEvent(TelemetryEvents.AGENT_SEND_GATED, metadata)
  }

  trackWidgetFavoriteToggled(metadata: WidgetFavoriteToggledMetadata): void {
    this.trackEvent(TelemetryEvents.WIDGET_FAVORITE_TOGGLED, metadata)
  }

  trackPromptEditorExposure(metadata: PromptEditorExposureMetadata): void {
    this.trackEvent(TelemetryEvents.PROMPT_EDITOR_EXPOSURE, metadata)
  }

  trackPromptEditorOpened(metadata: PromptEditorOpenedMetadata): void {
    this.trackEvent(TelemetryEvents.PROMPT_EDITOR_OPENED, metadata)
  }

  trackPromptEditorClosed(metadata: PromptEditorClosedMetadata): void {
    if (metadata.end_reason === 'pagehide') {
      this.captureOnTeardown(TelemetryEvents.PROMPT_EDITOR_CLOSED, metadata)
      return
    }
    this.trackEvent(TelemetryEvents.PROMPT_EDITOR_CLOSED, metadata)
  }

  trackLinkDedupDrop(metadata: LinkDedupDropMetadata): void {
    this.trackEvent(TelemetryEvents.LINK_DEDUP_DROP, metadata)
  }

  trackVersionUpdateSurfaceShown(
    metadata: VersionUpdateSurfaceShownMetadata,
  ): void {
    this.trackEvent(TelemetryEvents.VERSION_UPDATE_SURFACE_SHOWN, metadata)
  }

  trackVersionUpdateSurfaceResolved(
    metadata: VersionUpdateSurfaceResolvedMetadata,
  ): void {
    this.trackEvent(TelemetryEvents.VERSION_UPDATE_SURFACE_RESOLVED, metadata)
  }

  trackMessageLifecycleRecorded(
    metadata: MessageLifecycleRecordedMetadata,
  ): void {
    this.trackEvent(TelemetryEvents.MESSAGE_LIFECYCLE_RECORDED, metadata)
  }

  trackNamedValuesShadowDiffMismatch(
    metadata: NamedValuesShadowDiffMismatchMetadata,
  ): void {
    this.trackEvent(TelemetryEvents.NAMED_VALUES_SHADOW_DIFF_MISMATCH, metadata)
  }

  trackNamedValuesShadowDiffSummary(
    metadata: NamedValuesShadowDiffSummaryMetadata,
  ): void {
    this.trackEvent(TelemetryEvents.NAMED_VALUES_SHADOW_DIFF_SUMMARY, metadata)
  }

  trackPageView(pageName: string, properties?: PageViewMetadata): void {
    this.captureRaw(TelemetryEvents.PAGE_VIEW, {
      page_name: pageName,
      ...properties,
    })
  }
}
