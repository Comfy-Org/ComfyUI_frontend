import {
  getBillingTelemetryEventName,
  getBillingTelemetryEventPayload,
} from '@comfyorg/account-core/billing'
import type { BillingTelemetryEvent } from '@comfyorg/account-core/billing'
import type {
  ComfyDesktop2TelemetryBridge,
  ComfyDesktop2TelemetryValue,
} from '@comfyorg/comfyui-desktop-bridge-types'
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
  AgentMessageFeedbackMetadata,
  AgentMessageSentMetadata,
  ProactiveGreetingEnrolledMetadata,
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
  AgentReplyMediaLoadFailureMetadata,
  EmbeddedWorkflowLiftMetadata,
  AgentPaywallCtaMetadata,
  AgentPaywallShownMetadata,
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
  AgentStarterPromptPersonalizationMetadata,
  AgentStopClickedMetadata,
  AgentThreadStartedMetadata,
  AgentWorkflowBoundMetadata,
  AgentWorkflowAppliedMetadata,
  AuthMetadata,
  BeginCheckoutMetadata,
  DefaultViewSetMetadata,
  EnterLinearMetadata,
  ExecutionErrorMetadata,
  ExecutionSuccessMetadata,
  FirstRunScreenDismissedMetadata,
  HelpCenterClosedMetadata,
  HelpCenterOpenedMetadata,
  HelpResourceClickedMetadata,
  ImageLoadFailureMetadata,
  InAppSurveyEvent,
  InAppSurveyStage,
  LinkDedupDropMetadata,
  NamedValuesShadowDiffMismatchMetadata,
  NamedValuesShadowDiffSummaryMetadata,
  PromptEditorClosedMetadata,
  PromptEditorExposureMetadata,
  PromptEditorOpenedMetadata,
  NodeAddedMetadata,
  NodeSearchMetadata,
  NodeSearchResultMetadata,
  PageViewMetadata,
  PageVisibilityMetadata,
  RunButtonProperties,
  RunImageOutputMetadata,
  LocalMcpTelemetryEvent,
  ProjectsTelemetryEvent,
  LineageTelemetryEvent,
  RunOnCloudTelemetryEvent,
  SearchQueryMetadata,
  SettingChangedMetadata,
  ShareFlowMetadata,
  ShareLinkOpenedMetadata,
  SharedWorkflowRunMetadata,
  PaymentRecoveryClickedMetadata,
  AutoTopUpSkipRecoveryClickedMetadata,
  AutoTopUpSkipShownMetadata,
  PaymentRecoveryShownMetadata,
  ResubscribeClickMetadata,
  SubscriptionCancellationMetadata,
  SubscriptionMetadata,
  SubscriptionSuccessMetadata,
  SurveyResponses,
  TabCountMetadata,
  TelemetryEventName,
  TelemetryProvider,
  TemplateFilterMetadata,
  TemplateLibraryClosedMetadata,
  TemplateLibraryMetadata,
  TemplateMetadata,
  UiButtonClickMetadata,
  VersionUpdateSurfaceResolvedMetadata,
  VersionUpdateSurfaceShownMetadata,
  MessageLifecycleRecordedMetadata,
  WorkflowCreatedMetadata,
  WorkflowImportMetadata,
  WorkflowSavedMetadata,
} from '@comfyorg/telemetry/types'
import {
  CANCELLATION_STAGE_EVENTS,
  TelemetryEvents,
} from '@comfyorg/telemetry/types'

import { forwardDesktopRunImageOutput } from '@/platform/telemetry/desktopRunImageOutput'
import {
  getHostProactiveGreetingBridge,
  hostProactiveGreetingProperties,
  reportHostProactiveGreetingFailure,
} from '@/platform/telemetry/hostProactiveGreeting'
import {
  IN_APP_SURVEY_EVENTS,
  inAppSurveyProperties,
} from '@/platform/telemetry/utils/inAppSurvey'
import { normalizeSurveyResponses } from '@/platform/telemetry/utils/surveyNormalization'

type HostTelemetryProperties = Parameters<
  ComfyDesktop2TelemetryBridge['capture']
>[1]

function isHostTelemetryPrimitive(
  value: unknown,
): value is ComfyDesktop2TelemetryValue {
  return (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  )
}

function toHostTelemetryProperties(
  properties?: object,
): NonNullable<HostTelemetryProperties> {
  const out: NonNullable<HostTelemetryProperties> = {}
  for (const [key, value] of Object.entries(properties ?? {})) {
    if (isHostTelemetryPrimitive(value)) {
      out[key] = value
    } else if (Array.isArray(value) && value.every(isHostTelemetryPrimitive)) {
      out[key] = value
    }
  }

  out.frontend_version = __COMFYUI_FRONTEND_VERSION__
  out.frontend_commit = __COMFYUI_FRONTEND_COMMIT__
  return out
}

export async function enrollHostProactiveGreeting(
  metadata: ProactiveGreetingEnrolledMetadata,
  signal?: AbortSignal,
): Promise<boolean> {
  const telemetry = getHostProactiveGreetingBridge()
  if (!telemetry) return false
  const { canvas_state, copy_locale } = metadata
  try {
    const admitted: unknown = await telemetry.enrollProactiveGreeting({
      ...hostProactiveGreetingProperties(metadata),
      canvas_state,
      ...(copy_locale && { copy_locale }),
    })
    return admitted === true
  } catch {
    if (!signal?.aborted) reportHostProactiveGreetingFailure('enroll')
    return false
  }
}

/** Returns true when the host accepted this event; false lets the caller retry. */
export function trackHostProactiveGreetingMessage(
  metadata: AgentMessageSentMetadata,
): boolean {
  const { proactive_greeting: context, ...properties } = metadata
  if (!context) return false
  const telemetry = getHostProactiveGreetingBridge()
  if (!telemetry) return false
  try {
    telemetry.capture(
      TelemetryEvents.AGENT_MESSAGE_SENT,
      toHostTelemetryProperties({
        ...properties,
        ...hostProactiveGreetingProperties(context),
      }),
    )
    return true
  } catch {
    reportHostProactiveGreetingFailure('capture')
    return false
  }
}

export class HostTelemetrySink implements TelemetryProvider {
  private capture(event: TelemetryEventName, properties?: object): void {
    window.__comfyDesktop2?.Telemetry?.capture(
      event,
      toHostTelemetryProperties(properties),
    )
  }

  trackSignupOpened(): void {
    this.capture(TelemetryEvents.USER_SIGN_UP_OPENED)
  }

  trackAuth(metadata: AuthMetadata): void {
    this.capture(TelemetryEvents.USER_AUTH_COMPLETED, metadata)
  }

  trackUserLoggedIn(): void {
    this.capture(TelemetryEvents.USER_LOGGED_IN)
  }

  trackSubscription(
    event: 'modal_opened' | 'subscribe_clicked',
    metadata?: SubscriptionMetadata,
  ): void {
    this.capture(
      event === 'modal_opened'
        ? TelemetryEvents.SUBSCRIPTION_REQUIRED_MODAL_OPENED
        : TelemetryEvents.SUBSCRIBE_NOW_BUTTON_CLICKED,
      metadata,
    )
  }

  trackBeginCheckout(metadata: BeginCheckoutMetadata): void {
    this.capture(TelemetryEvents.BEGIN_CHECKOUT, metadata)
  }

  trackBillingEvent(event: BillingTelemetryEvent): void {
    this.capture(
      getBillingTelemetryEventName(event),
      getBillingTelemetryEventPayload(event),
    )
  }

  trackMonthlySubscriptionSucceeded(
    metadata?: SubscriptionSuccessMetadata,
  ): void {
    this.capture(TelemetryEvents.MONTHLY_SUBSCRIPTION_SUCCEEDED, metadata)
  }

  trackMonthlySubscriptionCancelled(): void {
    this.capture(TelemetryEvents.MONTHLY_SUBSCRIPTION_CANCELLED)
  }

  trackSubscriptionCancellation(
    event: 'flow_opened' | 'confirmed' | 'abandoned' | 'failed',
    metadata?: SubscriptionCancellationMetadata,
  ): void {
    this.capture(CANCELLATION_STAGE_EVENTS[event], metadata)
  }

  trackResubscribeClicked(metadata: ResubscribeClickMetadata): void {
    this.capture(TelemetryEvents.RESUBSCRIBE_BUTTON_CLICKED, metadata)
  }

  trackPaymentRecoveryShown(metadata: PaymentRecoveryShownMetadata): void {
    this.capture(TelemetryEvents.PAYMENT_RECOVERY_SHOWN, metadata)
  }

  trackPaymentRecoveryClicked(metadata: PaymentRecoveryClickedMetadata): void {
    this.capture(TelemetryEvents.PAYMENT_RECOVERY_CLICKED, metadata)
  }

  trackAutoTopUpSkipShown(metadata: AutoTopUpSkipShownMetadata): void {
    this.capture(TelemetryEvents.AUTO_TOP_UP_SKIP_SHOWN, metadata)
  }

  trackAutoTopUpSkipRecoveryClicked(
    metadata: AutoTopUpSkipRecoveryClickedMetadata,
  ): void {
    this.capture(TelemetryEvents.AUTO_TOP_UP_SKIP_RECOVERY_CLICKED, metadata)
  }

  trackAddApiCreditButtonClicked(metadata?: AddCreditsClickMetadata): void {
    this.capture(TelemetryEvents.ADD_API_CREDIT_BUTTON_CLICKED, metadata)
  }

  trackAgentPaywallShown(metadata: AgentPaywallShownMetadata): void {
    this.capture(TelemetryEvents.AGENT_PAYWALL_SHOWN, metadata)
  }

  trackAgentPaywallCtaClicked(metadata: AgentPaywallCtaMetadata): void {
    this.capture(TelemetryEvents.AGENT_PAYWALL_CTA_CLICKED, metadata)
  }

  trackAgentCreditTransitionNotice(
    metadata: AgentCreditTransitionNoticeMetadata,
  ): void {
    this.capture(TelemetryEvents.AGENT_CREDIT_TRANSITION_NOTICE, metadata)
  }

  trackApiCreditTopupButtonPurchaseClicked(amount: number): void {
    this.capture(TelemetryEvents.API_CREDIT_TOPUP_BUTTON_PURCHASE_CLICKED, {
      credit_amount: amount,
    })
  }

  trackApiCreditTopupSucceeded(): void {
    this.capture(TelemetryEvents.API_CREDIT_TOPUP_SUCCEEDED)
  }

  trackRunImageOutput(metadata: RunImageOutputMetadata): void {
    forwardDesktopRunImageOutput(metadata)
  }

  trackRunButton(properties: RunButtonProperties): void {
    this.capture(TelemetryEvents.RUN_BUTTON_CLICKED, properties)
  }

  trackSurvey(
    stage: 'opened' | 'submitted',
    responses?: SurveyResponses,
  ): void {
    this.capture(
      stage === 'opened'
        ? TelemetryEvents.USER_SURVEY_OPENED
        : TelemetryEvents.USER_SURVEY_SUBMITTED,
      responses ? normalizeSurveyResponses(responses) : undefined,
    )
  }

  trackInAppSurvey(stage: InAppSurveyStage, event: InAppSurveyEvent): void {
    this.capture(IN_APP_SURVEY_EVENTS[stage], inAppSurveyProperties(event))
  }

  trackEmailVerification(stage: 'opened' | 'requested' | 'completed'): void {
    const event =
      stage === 'opened'
        ? TelemetryEvents.USER_EMAIL_VERIFY_OPENED
        : stage === 'requested'
          ? TelemetryEvents.USER_EMAIL_VERIFY_REQUESTED
          : TelemetryEvents.USER_EMAIL_VERIFY_COMPLETED
    this.capture(event)
  }

  trackTemplate(metadata: TemplateMetadata): void {
    this.capture(TelemetryEvents.TEMPLATE_WORKFLOW_OPENED, metadata)
  }

  trackTemplateLibraryOpened(metadata: TemplateLibraryMetadata): void {
    this.capture(TelemetryEvents.TEMPLATE_LIBRARY_OPENED, metadata)
  }

  trackTemplateLibraryClosed(metadata: TemplateLibraryClosedMetadata): void {
    this.capture(TelemetryEvents.TEMPLATE_LIBRARY_CLOSED, metadata)
  }

  trackWorkflowImported(metadata: WorkflowImportMetadata): void {
    this.capture(TelemetryEvents.WORKFLOW_IMPORTED, metadata)
  }

  trackWorkflowSaved(metadata: WorkflowSavedMetadata): void {
    this.capture(TelemetryEvents.WORKFLOW_SAVED, metadata)
  }

  trackDefaultViewSet(metadata: DefaultViewSetMetadata): void {
    this.capture(TelemetryEvents.DEFAULT_VIEW_SET, metadata)
  }

  trackEnterLinear(metadata: EnterLinearMetadata): void {
    this.capture(TelemetryEvents.ENTER_LINEAR_MODE, metadata)
  }

  trackShareFlow(metadata: ShareFlowMetadata): void {
    this.capture(TelemetryEvents.SHARE_FLOW, metadata)
  }

  trackShareLinkOpened(metadata: ShareLinkOpenedMetadata): void {
    this.capture(TelemetryEvents.SHARE_LINK_OPENED, metadata)
  }

  trackPageVisibilityChanged(metadata: PageVisibilityMetadata): void {
    this.capture(TelemetryEvents.PAGE_VISIBILITY_CHANGED, metadata)
  }

  trackTabCount(metadata: TabCountMetadata): void {
    this.capture(TelemetryEvents.TAB_COUNT_TRACKING, metadata)
  }

  trackNodeSearch(metadata: NodeSearchMetadata): void {
    this.capture(TelemetryEvents.NODE_SEARCH, metadata)
  }

  trackNodeSearchResultSelected(metadata: NodeSearchResultMetadata): void {
    this.capture(TelemetryEvents.NODE_SEARCH_RESULT_SELECTED, metadata)
  }

  trackSearchQuery(metadata: SearchQueryMetadata): void {
    this.capture(TelemetryEvents.SEARCH_QUERY, metadata)
  }

  trackNodeAdded(metadata: NodeAddedMetadata): void {
    this.capture(TelemetryEvents.NODE_ADDED, metadata)
  }

  trackTemplateFilterChanged(metadata: TemplateFilterMetadata): void {
    this.capture(TelemetryEvents.TEMPLATE_FILTER_CHANGED, metadata)
  }

  trackHelpCenterOpened(metadata: HelpCenterOpenedMetadata): void {
    this.capture(TelemetryEvents.HELP_CENTER_OPENED, metadata)
  }

  trackHelpResourceClicked(metadata: HelpResourceClickedMetadata): void {
    this.capture(TelemetryEvents.HELP_RESOURCE_CLICKED, metadata)
  }

  trackHelpCenterClosed(metadata: HelpCenterClosedMetadata): void {
    this.capture(TelemetryEvents.HELP_CENTER_CLOSED, metadata)
  }

  trackWorkflowCreated(metadata: WorkflowCreatedMetadata): void {
    this.capture(TelemetryEvents.WORKFLOW_CREATED, metadata)
  }

  trackExecutionError(metadata: ExecutionErrorMetadata): void {
    this.capture(TelemetryEvents.EXECUTION_ERROR, metadata)
  }

  trackExecutionSuccess(metadata: ExecutionSuccessMetadata): void {
    this.capture(TelemetryEvents.EXECUTION_SUCCESS, metadata)
  }

  trackSharedWorkflowRun(metadata: SharedWorkflowRunMetadata): void {
    this.capture(TelemetryEvents.SHARED_WORKFLOW_RUN, metadata)
  }

  trackSettingChanged(metadata: SettingChangedMetadata): void {
    this.capture(TelemetryEvents.SETTING_CHANGED, metadata)
  }

  trackUiButtonClicked(metadata: UiButtonClickMetadata): void {
    this.capture(TelemetryEvents.UI_BUTTON_CLICKED, metadata)
  }

  trackRunOnCloudEvent(event: RunOnCloudTelemetryEvent): void {
    this.capture(event.name, event.properties)
  }

  trackLocalMcpEvent(event: LocalMcpTelemetryEvent): void {
    this.capture(event.name, event.properties)
  }

  trackProjectsEvent(event: ProjectsTelemetryEvent): void {
    this.capture(event.name, event.properties)
  }

  trackLineageEvent(event: LineageTelemetryEvent): void {
    this.capture(event.name, event.properties)
  }

  trackAgentMessageFeedback(metadata: AgentMessageFeedbackMetadata): void {
    this.capture(TelemetryEvents.AGENT_MESSAGE_FEEDBACK, metadata)
  }

  trackAgentCompareShown(metadata: AgentCompareMetadata): void {
    this.capture(TelemetryEvents.AGENT_COMPARE_SHOWN, metadata)
  }

  trackAgentCompareDragged(metadata: AgentCompareMetadata): void {
    this.capture(TelemetryEvents.AGENT_COMPARE_DRAGGED, metadata)
  }

  trackAgentCompareInspected(metadata: AgentCompareInspectedMetadata): void {
    this.capture(TelemetryEvents.AGENT_COMPARE_INSPECTED, metadata)
  }

  trackAgentPanelOpened(metadata: AgentPanelOpenedMetadata): void {
    this.capture(TelemetryEvents.AGENT_PANEL_OPENED, metadata)
  }

  trackNewTabScreenShown(metadata: NewTabScreenShownMetadata): void {
    this.capture(TelemetryEvents.NEW_TAB_SCREEN_SHOWN, metadata)
  }

  trackNewTabAction(metadata: NewTabActionMetadata): void {
    this.capture(TelemetryEvents.NEW_TAB_ACTION, metadata)
  }

  trackAgentPanelClosed(metadata: AgentPanelClosedMetadata): void {
    this.capture(TelemetryEvents.AGENT_PANEL_CLOSED, metadata)
  }

  trackAgentReplyMediaLoadFailed(
    metadata: AgentReplyMediaLoadFailureMetadata,
  ): void {
    this.capture(TelemetryEvents.AGENT_REPLY_MEDIA_LOAD_FAILED, metadata)
  }

  // fallow-ignore-next-line unused-class-member
  trackEmbeddedWorkflowLift(metadata: EmbeddedWorkflowLiftMetadata): void {
    this.capture(
      TelemetryEvents.AGENT_EMBEDDED_WORKFLOW_LIFT_ATTEMPTED,
      metadata,
    )
  }

  /**
   * Only the lightbox player is forwarded. Node previews retry and re-render
   * constantly, and the host has never received them; the lightbox is opened
   * one video at a time, so a failure there is one user who saw a dead player.
   */
  trackImageLoadFailed(metadata: ImageLoadFailureMetadata): void {
    if (metadata.source !== 'lightbox_video') return
    this.capture(TelemetryEvents.IMAGE_LOAD_FAILED, metadata)
  }

  trackAgentPanelRenderStalled(
    metadata: AgentPanelRenderStalledMetadata,
  ): void {
    this.capture(TelemetryEvents.AGENT_PANEL_RENDER_STALLED, metadata)
  }

  trackAgentEntryButtonClicked(
    metadata: AgentEntryButtonClickedMetadata,
  ): void {
    this.capture(TelemetryEvents.AGENT_ENTRY_BUTTON_CLICKED, metadata)
  }

  trackAgentCloseButtonClicked(): void {
    this.capture(TelemetryEvents.AGENT_CLOSE_BUTTON_CLICKED)
  }

  trackAgentConsentShown(metadata: AgentConsentShownMetadata): void {
    this.capture(TelemetryEvents.AGENT_CONSENT_SHOWN, metadata)
  }

  trackAgentConsentResolved(metadata: AgentConsentResolvedMetadata): void {
    this.capture(TelemetryEvents.AGENT_CONSENT_RESOLVED, metadata)
  }

  trackAgentOnboardingShown(): void {
    this.capture(TelemetryEvents.AGENT_ONBOARDING_SHOWN)
  }

  trackAgentOnboardingStep(metadata: AgentOnboardingStepMetadata): void {
    this.capture(TelemetryEvents.AGENT_ONBOARDING_STEP, metadata)
  }

  trackAgentMessageSent(metadata: AgentMessageSentMetadata): void {
    if (trackHostProactiveGreetingMessage(metadata)) return
    const { proactive_greeting: _, ...properties } = metadata
    this.capture(TelemetryEvents.AGENT_MESSAGE_SENT, properties)
  }

  trackProactiveGreetingEnrolled(
    metadata: ProactiveGreetingEnrolledMetadata,
  ): Promise<boolean> {
    return enrollHostProactiveGreeting(metadata)
  }

  trackAgentStarterPromptClicked(
    metadata: AgentStarterPromptClickedMetadata,
  ): void {
    this.capture(TelemetryEvents.AGENT_STARTER_PROMPT_CLICKED, metadata)
  }

  // fallow-ignore-next-line unused-class-member
  trackAgentStarterPromptPersonalization(
    metadata: AgentStarterPromptPersonalizationMetadata
  ): void {
    this.capture(TelemetryEvents.AGENT_STARTER_PROMPT_PERSONALIZATION, metadata)
  }

  trackAgentFreeUseNotice(metadata: AgentFreeUseNoticeMetadata): void {
    this.capture(TelemetryEvents.AGENT_FREE_USE_NOTICE, metadata)
  }

  trackAgentFreeUseExposure(metadata: AgentFreeUseExposureMetadata): void {
    this.capture(TelemetryEvents.AGENT_FREE_USE_EXPOSURE, metadata)
  }

  trackAgentCreditUsageExposure(
    metadata: AgentCreditUsageExposureMetadata,
  ): void {
    this.capture(TelemetryEvents.AGENT_CREDIT_USAGE_EXPOSURE, metadata)
  }

  trackAgentNodeTagged(metadata: AgentNodeTaggedMetadata): void {
    this.capture(TelemetryEvents.AGENT_NODE_TAGGED, metadata)
  }

  trackAgentSkillSelected(metadata: AgentSkillSelectedMetadata): void {
    this.capture(TelemetryEvents.AGENT_SKILL_SELECTED, metadata)
  }

  trackAgentSkillSaved(metadata: AgentSkillSavedMetadata): void {
    this.capture(TelemetryEvents.AGENT_SKILL_SAVED, metadata)
  }

  trackAgentAttachButtonClicked(
    metadata: AgentAttachButtonClickedMetadata,
  ): void {
    this.capture(TelemetryEvents.AGENT_ATTACH_BUTTON_CLICKED, metadata)
  }

  trackAgentWorkflowApplied(metadata: AgentWorkflowAppliedMetadata): void {
    this.capture(TelemetryEvents.AGENT_WORKFLOW_APPLIED, metadata)
  }

  // fallow-ignore-next-line unused-class-member
  trackAgentGraphProjection(metadata: AgentGraphProjectionMetadata): void {
    this.capture(TelemetryEvents.AGENT_GRAPH_PROJECTION, metadata)
  }

  trackAgentStopClicked(metadata: AgentStopClickedMetadata): void {
    this.capture(TelemetryEvents.AGENT_STOP_CLICKED, metadata)
  }

  trackAgentError(metadata: AgentErrorMetadata): void {
    this.capture(TelemetryEvents.AGENT_ERROR, metadata)
  }

  trackAgentWorkflowBound(metadata: AgentWorkflowBoundMetadata): void {
    this.capture(TelemetryEvents.AGENT_WORKFLOW_BOUND, metadata)
  }

  trackAgentTargetUnavailable(metadata: AgentTargetUnavailableMetadata): void {
    this.capture(TelemetryEvents.AGENT_TARGET_UNAVAILABLE, metadata)
  }

  trackAgentRunApprovalShown(metadata: AgentRunApprovalShownMetadata): void {
    this.capture(TelemetryEvents.AGENT_RUN_APPROVAL_SHOWN, metadata)
  }

  trackAgentRunCostEstimateShown(
    metadata: AgentRunCostEstimateShownMetadata,
  ): void {
    this.capture(TelemetryEvents.AGENT_RUN_COST_ESTIMATE_SHOWN, metadata)
  }

  trackAgentRunApprovalResolved(
    metadata: AgentRunApprovalResolvedMetadata,
  ): void {
    this.capture(TelemetryEvents.AGENT_RUN_APPROVAL_RESOLVED, metadata)
  }

  trackAgentRunApprovalAnswerFailed(
    metadata: AgentRunApprovalAnswerFailedMetadata,
  ): void {
    this.capture(TelemetryEvents.AGENT_RUN_APPROVAL_ANSWER_FAILED, metadata)
  }

  trackAgentRunApprovalRecoveryAttempted(
    metadata: AgentRunApprovalRecoveryAttemptedMetadata,
  ): void {
    this.capture(
      TelemetryEvents.AGENT_RUN_APPROVAL_RECOVERY_ATTEMPTED,
      metadata,
    )
  }

  trackAgentRunApprovalRecoveryOutcome(
    metadata: AgentRunApprovalRecoveryOutcomeMetadata,
  ): void {
    this.capture(TelemetryEvents.AGENT_RUN_APPROVAL_RECOVERY_OUTCOME, metadata)
  }

  // fallow-ignore-next-line unused-class-member
  trackAgentRunApprovalRecoverySkipped(
    metadata: AgentRunApprovalRecoverySkippedMetadata,
  ): void {
    this.capture(TelemetryEvents.AGENT_RUN_APPROVAL_RECOVERY_SKIPPED, metadata)
  }

  trackAgentRunModeChanged(metadata: AgentRunModeChangedMetadata): void {
    this.capture(TelemetryEvents.AGENT_RUN_MODE_CHANGED, metadata)
  }

  trackAgentThreadStarted(metadata: AgentThreadStartedMetadata): void {
    this.capture(TelemetryEvents.AGENT_THREAD_STARTED, metadata)
  }

  trackAgentConsentNotOffered(metadata: AgentConsentNotOfferedMetadata): void {
    this.capture(TelemetryEvents.AGENT_CONSENT_NOT_OFFERED, metadata)
  }

  trackAgentConsentOfferExited(
    metadata: AgentConsentOfferExitedMetadata,
  ): void {
    this.capture(TelemetryEvents.AGENT_CONSENT_OFFER_EXITED, metadata)
  }

  trackAgentOnboardingNotShown(
    metadata: AgentOnboardingNotShownMetadata,
  ): void {
    this.capture(TelemetryEvents.AGENT_ONBOARDING_NOT_SHOWN, metadata)
  }

  trackFirstRunScreenDismissed(
    metadata: FirstRunScreenDismissedMetadata,
  ): void {
    this.capture(TelemetryEvents.FIRST_RUN_SCREEN_DISMISSED, metadata)
  }

  trackAgentSendGated(metadata: AgentSendGatedMetadata): void {
    this.capture(TelemetryEvents.AGENT_SEND_GATED, metadata)
  }

  trackLinkDedupDrop(metadata: LinkDedupDropMetadata): void {
    this.capture(TelemetryEvents.LINK_DEDUP_DROP, metadata)
  }

  trackVersionUpdateSurfaceShown(
    metadata: VersionUpdateSurfaceShownMetadata,
  ): void {
    this.capture(TelemetryEvents.VERSION_UPDATE_SURFACE_SHOWN, metadata)
  }

  trackVersionUpdateSurfaceResolved(
    metadata: VersionUpdateSurfaceResolvedMetadata,
  ): void {
    this.capture(TelemetryEvents.VERSION_UPDATE_SURFACE_RESOLVED, metadata)
  }

  trackMessageLifecycleRecorded(
    metadata: MessageLifecycleRecordedMetadata,
  ): void {
    this.capture(TelemetryEvents.MESSAGE_LIFECYCLE_RECORDED, metadata)
  }

  trackPromptEditorExposure(metadata: PromptEditorExposureMetadata): void {
    this.capture(TelemetryEvents.PROMPT_EDITOR_EXPOSURE, metadata)
  }

  trackPromptEditorOpened(metadata: PromptEditorOpenedMetadata): void {
    this.capture(TelemetryEvents.PROMPT_EDITOR_OPENED, metadata)
  }

  trackPromptEditorClosed(metadata: PromptEditorClosedMetadata): void {
    this.capture(TelemetryEvents.PROMPT_EDITOR_CLOSED, metadata)
  }

  trackNamedValuesShadowDiffMismatch(
    metadata: NamedValuesShadowDiffMismatchMetadata,
  ): void {
    this.capture(TelemetryEvents.NAMED_VALUES_SHADOW_DIFF_MISMATCH, metadata)
  }

  trackNamedValuesShadowDiffSummary(
    metadata: NamedValuesShadowDiffSummaryMetadata,
  ): void {
    this.capture(TelemetryEvents.NAMED_VALUES_SHADOW_DIFF_SUMMARY, metadata)
  }

  trackPageView(pageName: string, properties?: PageViewMetadata): void {
    this.capture(TelemetryEvents.PAGE_VIEW, {
      page_name: pageName,
      ...properties,
    })
  }
}
