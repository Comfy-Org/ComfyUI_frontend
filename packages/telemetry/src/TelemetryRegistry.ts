import type {
  BillingTelemetryEvent,
  CheckoutJourneyTelemetryEvent,
} from '@comfyorg/account-core/billing'
import type {
  SsoTelemetryEvent,
  WebSessionTelemetryEvent,
} from '@comfyorg/account-core/telemetry'

import type {
  AddCreditsClickMetadata,
  AgentAttachButtonClickedMetadata,
  AgentConsentNotOfferedMetadata,
  AgentConsentOfferExitedMetadata,
  AgentConsentResolvedMetadata,
  AgentConsentShownMetadata,
  AgentCreditTransitionNoticeMetadata,
  AgentCreditUsageExposureMetadata,
  AgentPaywallCtaMetadata,
  AgentPaywallShownMetadata,
  AgentEntryButtonClickedMetadata,
  AgentErrorMetadata,
  AgentFreeUseExposureMetadata,
  AgentFreeUseNoticeMetadata,
  AgentGraphProjectionMetadata,
  AgentMessageSentMetadata,
  ProactiveGreetingEnrolledMetadata,
  AgentMessageFeedbackMetadata,
  AgentNodeTaggedMetadata,
  AgentOnboardingNotShownMetadata,
  AgentSendGatedMetadata,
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
  AgentTargetUnavailableMetadata,
  AgentThreadStartedMetadata,
  AgentWorkflowBoundMetadata,
  AgentWorkflowAppliedMetadata,
  AuthErrorMetadata,
  AssetDownloadMetadata,
  AuthMetadata,
  BeginCheckoutMetadata,
  BootstrapCompleteMetadata,
  CustomDeploymentTelemetryEvent,
  ProjectsTelemetryEvent,
  LineageTelemetryEvent,
  DefaultViewSetMetadata,
  EnterLinearMetadata,
  ExecutionErrorMetadata,
  ExecutionOutcomeMetadata,
  RunImageOutputMetadata,
  ExecutionSuccessMetadata,
  FirstRunScreenDismissedMetadata,
  HelpCenterClosedMetadata,
  HelpCenterOpenedMetadata,
  VersionUpdateSurfaceResolvedMetadata,
  VersionUpdateSurfaceShownMetadata,
  MessageLifecycleRecordedMetadata,
  HelpResourceClickedMetadata,
  ImageLoadFailureMetadata,
  InAppSurveyEvent,
  InAppSurveyStage,
  LinkDedupDropMetadata,
  NamedValuesShadowDiffMismatchMetadata,
  NamedValuesShadowDiffSummaryMetadata,
  NodeAddedMetadata,
  NodeSearchMetadata,
  NodeSearchResultMetadata,
  OnboardingTourMetadata,
  OnboardingTourNudgeMetadata,
  OnboardingTourNudgeStage,
  OnboardingTourStage,
  OnboardingTourStepMetadata,
  OnboardingTourStepStage,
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
  LocalMcpTelemetryEvent,
  RunOnCloudTelemetryEvent,
  ShareFlowMetadata,
  ShareLinkOpenedMetadata,
  SettingChangedMetadata,
  SharedWorkflowRunMetadata,
  ShellLayoutMetadata,
  SubscriptionCancellationMetadata,
  SubscriptionMetadata,
  SubscriptionSuccessMetadata,
  SurveyResponses,
  TabCountMetadata,
  TelemetryDispatcher,
  TelemetryProvider,
  FetchStatusRetryMetadata,
  FetchTimeoutMetadata,
  TemplateFilterMetadata,
  TemplateLibraryClosedMetadata,
  TemplateLibraryMetadata,
  TemplateMetadata,
  UiButtonClickMetadata,
  UnifiedAuthRefreshMetadata,
  UnifiedAuthRetryMetadata,
  UnroutableJobFrameMetadata,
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
  WorkspaceScopeMismatchMetadata,
  WorkspaceTelemetryContext,
} from './types'

/**
 * Registry that holds multiple telemetry providers and dispatches
 * all tracking calls to each registered provider.
 *
 * Implements TelemetryDispatcher (all methods required) while dispatching
 * to TelemetryProvider instances using optional chaining since providers
 * only implement the methods they care about.
 */
export class TelemetryRegistry implements TelemetryDispatcher {
  private providers: TelemetryProvider[] = []

  registerProvider(provider: TelemetryProvider): void {
    this.providers.push(provider)
  }

  private dispatch(action: (provider: TelemetryProvider) => void): void {
    this.providers.forEach((provider) => {
      try {
        action(provider)
      } catch (error) {
        console.error('[Telemetry] Provider dispatch failed', error)
      }
    })
  }

  trackSignupOpened(): void {
    this.dispatch((provider) => provider.trackSignupOpened?.())
  }

  trackAuth(metadata: AuthMetadata): void {
    this.dispatch((provider) => provider.trackAuth?.(metadata))
  }

  trackAuthFailed(metadata: AuthErrorMetadata): void {
    this.dispatch((provider) => provider.trackAuthFailed?.(metadata))
  }

  trackUnifiedAuthRetry(metadata: UnifiedAuthRetryMetadata): void {
    this.dispatch((provider) => provider.trackUnifiedAuthRetry?.(metadata))
  }

  trackUnifiedAuthRefresh(metadata: UnifiedAuthRefreshMetadata): void {
    this.dispatch((provider) => provider.trackUnifiedAuthRefresh?.(metadata))
  }

  trackWebSessionEvent(event: WebSessionTelemetryEvent): void {
    this.dispatch((provider) => provider.trackWebSessionEvent?.(event))
  }

  trackSsoEvent(event: SsoTelemetryEvent): void {
    this.dispatch((provider) => provider.trackSsoEvent?.(event))
  }

  trackImageLoadFailed(metadata: ImageLoadFailureMetadata): void {
    this.dispatch((provider) => provider.trackImageLoadFailed?.(metadata))
  }

  trackAgentReplyMediaLoadFailed(
    metadata: AgentReplyMediaLoadFailureMetadata,
  ): void {
    this.dispatch((provider) =>
      provider.trackAgentReplyMediaLoadFailed?.(metadata),
    )
  }

  trackEmbeddedWorkflowLift(metadata: EmbeddedWorkflowLiftMetadata): void {
    this.dispatch((provider) => provider.trackEmbeddedWorkflowLift?.(metadata))
  }

  trackAssetDownload(metadata: AssetDownloadMetadata): void {
    this.dispatch((provider) => provider.trackAssetDownload?.(metadata))
  }

  trackBootstrapComplete(metadata: BootstrapCompleteMetadata): void {
    this.dispatch((provider) => provider.trackBootstrapComplete?.(metadata))
  }

  trackFeatureFlagEvaluation(key: string, value: unknown): void {
    this.dispatch((provider) =>
      provider.trackFeatureFlagEvaluation?.(key, value),
    )
  }

  trackUserLoggedIn(): void {
    this.dispatch((provider) => provider.trackUserLoggedIn?.())
  }

  trackCatalogTemplatesSessionStarted(): void {
    this.dispatch((provider) =>
      provider.trackCatalogTemplatesSessionStarted?.(),
    )
  }

  trackCatalogTemplatesRecovered(): void {
    this.dispatch((provider) => provider.trackCatalogTemplatesRecovered?.())
  }

  trackSubscription(
    event: 'modal_opened' | 'subscribe_clicked',
    metadata?: SubscriptionMetadata,
  ): void {
    this.dispatch((provider) => provider.trackSubscription?.(event, metadata))
  }

  trackBeginCheckout(metadata: BeginCheckoutMetadata): void {
    this.dispatch((provider) => provider.trackBeginCheckout?.(metadata))
  }

  trackMonthlySubscriptionSucceeded(
    metadata?: SubscriptionSuccessMetadata,
  ): void {
    this.dispatch((provider) =>
      provider.trackMonthlySubscriptionSucceeded?.(metadata),
    )
  }

  trackMonthlySubscriptionCancelled(): void {
    this.dispatch((provider) => provider.trackMonthlySubscriptionCancelled?.())
  }

  trackSubscriptionCancellation(
    event: 'flow_opened' | 'confirmed' | 'abandoned' | 'failed',
    metadata?: SubscriptionCancellationMetadata,
  ): void {
    this.dispatch((provider) =>
      provider.trackSubscriptionCancellation?.(event, metadata),
    )
  }

  trackResubscribeClicked(metadata: ResubscribeClickMetadata): void {
    this.dispatch((provider) => provider.trackResubscribeClicked?.(metadata))
  }

  trackPaymentRecoveryShown(metadata: PaymentRecoveryShownMetadata): void {
    this.dispatch((provider) => provider.trackPaymentRecoveryShown?.(metadata))
  }

  trackPaymentRecoveryClicked(metadata: PaymentRecoveryClickedMetadata): void {
    this.dispatch((provider) =>
      provider.trackPaymentRecoveryClicked?.(metadata),
    )
  }

  trackBillingAddressCorrectionShown(
    metadata: BillingAddressCorrectionMetadata,
  ): void {
    this.dispatch((provider) =>
      provider.trackBillingAddressCorrectionShown?.(metadata),
    )
  }

  trackBillingAddressCorrectionClicked(
    metadata: BillingAddressCorrectionMetadata,
  ): void {
    this.dispatch((provider) =>
      provider.trackBillingAddressCorrectionClicked?.(metadata),
    )
  }

  trackBillingAddressCorrectionSessionFailed(
    metadata: BillingAddressSessionFailedMetadata,
  ): void {
    this.dispatch((provider) =>
      provider.trackBillingAddressCorrectionSessionFailed?.(metadata),
    )
  }

  trackBillingAddressCorrectionReturned(
    metadata: BillingAddressReturnedMetadata,
  ): void {
    this.dispatch((provider) =>
      provider.trackBillingAddressCorrectionReturned?.(metadata),
    )
  }

  trackTaxExemptionViewed(metadata: TaxExemptionStatusMetadata): void {
    this.dispatch((provider) => provider.trackTaxExemptionViewed?.(metadata))
  }

  trackTaxExemptionUploadOpened(metadata: TaxExemptionStatusMetadata): void {
    this.dispatch((provider) =>
      provider.trackTaxExemptionUploadOpened?.(metadata),
    )
  }

  trackTaxExemptionSubmitted(metadata: TaxExemptionSubmittedMetadata): void {
    this.dispatch((provider) => provider.trackTaxExemptionSubmitted?.(metadata))
  }

  trackTaxExemptionUploadFailed(
    metadata: TaxExemptionUploadFailedMetadata,
  ): void {
    this.dispatch((provider) =>
      provider.trackTaxExemptionUploadFailed?.(metadata),
    )
  }

  trackAutoTopUpSkipShown(metadata: AutoTopUpSkipShownMetadata): void {
    this.dispatch((provider) => provider.trackAutoTopUpSkipShown?.(metadata))
  }

  trackAutoTopUpSkipRecoveryClicked(
    metadata: AutoTopUpSkipRecoveryClickedMetadata,
  ): void {
    this.dispatch((provider) =>
      provider.trackAutoTopUpSkipRecoveryClicked?.(metadata),
    )
  }

  trackAddApiCreditButtonClicked(metadata?: AddCreditsClickMetadata): void {
    this.dispatch((provider) =>
      provider.trackAddApiCreditButtonClicked?.(metadata),
    )
  }

  trackApiCreditTopupButtonPurchaseClicked(amount: number): void {
    this.dispatch((provider) =>
      provider.trackApiCreditTopupButtonPurchaseClicked?.(amount),
    )
  }

  trackApiCreditTopupSucceeded(): void {
    this.dispatch((provider) => provider.trackApiCreditTopupSucceeded?.())
  }

  trackWorkspaceInviteSent(metadata: WorkspaceInviteMetadata): void {
    this.dispatch((provider) => provider.trackWorkspaceInviteSent?.(metadata))
  }

  trackWorkspaceInviteFailed(metadata: WorkspaceInviteFailedMetadata): void {
    this.dispatch((provider) => provider.trackWorkspaceInviteFailed?.(metadata))
  }

  trackBillingEvent(event: BillingTelemetryEvent): void {
    this.dispatch((provider) => provider.trackBillingEvent?.(event))
  }

  setWorkspaceContext(context: WorkspaceTelemetryContext | undefined): void {
    this.dispatch((provider) => provider.setWorkspaceContext?.(context))
  }

  trackWorkspaceScopeMismatch(metadata: WorkspaceScopeMismatchMetadata): void {
    this.dispatch((provider) =>
      provider.trackWorkspaceScopeMismatch?.(metadata),
    )
  }

  trackCheckoutJourneyEvent(event: CheckoutJourneyTelemetryEvent): void {
    this.dispatch((provider) => provider.trackCheckoutJourneyEvent?.(event))
  }

  trackAgentPaywallShown(metadata: AgentPaywallShownMetadata): void {
    this.dispatch((provider) => provider.trackAgentPaywallShown?.(metadata))
  }

  trackAgentPaywallCtaClicked(metadata: AgentPaywallCtaMetadata): void {
    this.dispatch((provider) =>
      provider.trackAgentPaywallCtaClicked?.(metadata),
    )
  }

  trackAgentCreditTransitionNotice(
    metadata: AgentCreditTransitionNoticeMetadata,
  ): void {
    this.dispatch((provider) =>
      provider.trackAgentCreditTransitionNotice?.(metadata),
    )
  }

  trackRunButton(properties: RunButtonProperties): void {
    this.dispatch((provider) => provider.trackRunButton?.(properties))
  }

  trackSurvey(
    stage: 'opened' | 'submitted',
    responses?: SurveyResponses,
  ): void {
    this.dispatch((provider) => provider.trackSurvey?.(stage, responses))
  }

  trackInAppSurvey(stage: InAppSurveyStage, event: InAppSurveyEvent): void {
    this.dispatch((provider) => provider.trackInAppSurvey?.(stage, event))
  }

  trackOnboardingTour(
    stage: OnboardingTourStepStage,
    metadata: OnboardingTourStepMetadata,
  ): void
  trackOnboardingTour(
    stage: OnboardingTourNudgeStage,
    metadata: OnboardingTourNudgeMetadata,
  ): void
  trackOnboardingTour(
    stage: OnboardingTourStage,
    metadata: OnboardingTourMetadata,
  ): void {
    this.dispatch((provider) => {
      const track = provider.trackOnboardingTour as
        | ((s: OnboardingTourStage, m: OnboardingTourMetadata) => void)
        | undefined
      track?.call(provider, stage, metadata)
    })
  }

  trackEmailVerification(stage: 'opened' | 'requested' | 'completed'): void {
    this.dispatch((provider) => provider.trackEmailVerification?.(stage))
  }

  trackTemplate(metadata: TemplateMetadata): void {
    this.dispatch((provider) => provider.trackTemplate?.(metadata))
  }

  trackTemplateLibraryOpened(metadata: TemplateLibraryMetadata): void {
    this.dispatch((provider) => provider.trackTemplateLibraryOpened?.(metadata))
  }

  trackTemplateLibraryClosed(metadata: TemplateLibraryClosedMetadata): void {
    this.dispatch((provider) => provider.trackTemplateLibraryClosed?.(metadata))
  }

  trackWorkflowImported(metadata: WorkflowImportMetadata): void {
    this.dispatch((provider) => provider.trackWorkflowImported?.(metadata))
  }

  trackWorkflowOpened(metadata: WorkflowImportMetadata): void {
    this.dispatch((provider) => provider.trackWorkflowOpened?.(metadata))
  }

  trackWorkflowLinkOpened(metadata: WorkflowLinkOpenedMetadata): void {
    this.dispatch((provider) => provider.trackWorkflowLinkOpened?.(metadata))
  }

  trackWorkflowSaved(metadata: WorkflowSavedMetadata): void {
    this.dispatch((provider) => provider.trackWorkflowSaved?.(metadata))
  }

  trackDefaultViewSet(metadata: DefaultViewSetMetadata): void {
    this.dispatch((provider) => provider.trackDefaultViewSet?.(metadata))
  }

  trackEnterLinear(metadata: EnterLinearMetadata): void {
    this.dispatch((provider) => provider.trackEnterLinear?.(metadata))
  }

  trackShareFlow(metadata: ShareFlowMetadata): void {
    this.dispatch((provider) => provider.trackShareFlow?.(metadata))
  }

  trackShareLinkOpened(metadata: ShareLinkOpenedMetadata): void {
    this.dispatch((provider) => provider.trackShareLinkOpened?.(metadata))
  }

  trackPageVisibilityChanged(metadata: PageVisibilityMetadata): void {
    this.dispatch((provider) => provider.trackPageVisibilityChanged?.(metadata))
  }

  trackTabCount(metadata: TabCountMetadata): void {
    this.dispatch((provider) => provider.trackTabCount?.(metadata))
  }

  trackShellLayout(metadata: ShellLayoutMetadata): void {
    this.dispatch((provider) => provider.trackShellLayout?.(metadata))
  }

  trackNodeSearch(metadata: NodeSearchMetadata): void {
    this.dispatch((provider) => provider.trackNodeSearch?.(metadata))
  }

  trackNodeSearchResultSelected(metadata: NodeSearchResultMetadata): void {
    this.dispatch((provider) =>
      provider.trackNodeSearchResultSelected?.(metadata),
    )
  }

  trackSearchQuery(metadata: SearchQueryMetadata): void {
    this.dispatch((provider) => provider.trackSearchQuery?.(metadata))
  }

  trackNodeAdded(metadata: NodeAddedMetadata): void {
    this.dispatch((provider) => provider.trackNodeAdded?.(metadata))
  }

  trackTemplateFilterChanged(metadata: TemplateFilterMetadata): void {
    this.dispatch((provider) => provider.trackTemplateFilterChanged?.(metadata))
  }

  trackVersionUpdateSurfaceShown(
    metadata: VersionUpdateSurfaceShownMetadata,
  ): void {
    this.dispatch((provider) =>
      provider.trackVersionUpdateSurfaceShown?.(metadata),
    )
  }

  trackVersionUpdateSurfaceResolved(
    metadata: VersionUpdateSurfaceResolvedMetadata,
  ): void {
    this.dispatch((provider) =>
      provider.trackVersionUpdateSurfaceResolved?.(metadata),
    )
  }

  trackMessageLifecycleRecorded(
    metadata: MessageLifecycleRecordedMetadata,
  ): void {
    this.dispatch((provider) =>
      provider.trackMessageLifecycleRecorded?.(metadata),
    )
  }

  trackHelpCenterOpened(metadata: HelpCenterOpenedMetadata): void {
    this.dispatch((provider) => provider.trackHelpCenterOpened?.(metadata))
  }

  trackHelpResourceClicked(metadata: HelpResourceClickedMetadata): void {
    this.dispatch((provider) => provider.trackHelpResourceClicked?.(metadata))
  }

  trackHelpCenterClosed(metadata: HelpCenterClosedMetadata): void {
    this.dispatch((provider) => provider.trackHelpCenterClosed?.(metadata))
  }

  trackWorkflowCreated(metadata: WorkflowCreatedMetadata): void {
    this.dispatch((provider) => provider.trackWorkflowCreated?.(metadata))
  }

  trackWorkflowExecution(): void {
    this.dispatch((provider) => provider.trackWorkflowExecution?.())
  }

  trackRunImageOutput(metadata: RunImageOutputMetadata): void {
    this.dispatch((provider) => provider.trackRunImageOutput?.(metadata))
  }

  trackExecutionOutcome(metadata: ExecutionOutcomeMetadata): void {
    this.dispatch((provider) => provider.trackExecutionOutcome?.(metadata))
  }

  trackExecutionError(metadata: ExecutionErrorMetadata): void {
    this.dispatch((provider) => provider.trackExecutionError?.(metadata))
  }

  trackExecutionSuccess(metadata: ExecutionSuccessMetadata): void {
    this.dispatch((provider) => provider.trackExecutionSuccess?.(metadata))
  }

  trackSharedWorkflowRun(metadata: SharedWorkflowRunMetadata): void {
    this.dispatch((provider) => provider.trackSharedWorkflowRun?.(metadata))
  }

  trackSettingChanged(metadata: SettingChangedMetadata): void {
    this.dispatch((provider) => provider.trackSettingChanged?.(metadata))
  }

  trackUiButtonClicked(metadata: UiButtonClickMetadata): void {
    this.dispatch((provider) => provider.trackUiButtonClicked?.(metadata))
  }

  trackRunOnCloudEvent(event: RunOnCloudTelemetryEvent): void {
    this.dispatch((provider) => provider.trackRunOnCloudEvent?.(event))
  }

  trackLocalMcpEvent(event: LocalMcpTelemetryEvent): void {
    this.dispatch((provider) => provider.trackLocalMcpEvent?.(event))
  }

  trackCustomDeploymentEvent(event: CustomDeploymentTelemetryEvent): void {
    this.dispatch((provider) => provider.trackCustomDeploymentEvent?.(event))
  }

  trackProjectsEvent(event: ProjectsTelemetryEvent): void {
    this.dispatch((provider) => provider.trackProjectsEvent?.(event))
  }

  trackLineageEvent(event: LineageTelemetryEvent): void {
    this.dispatch((provider) => provider.trackLineageEvent?.(event))
  }

  trackAgentMessageFeedback(metadata: AgentMessageFeedbackMetadata): void {
    this.dispatch((provider) => provider.trackAgentMessageFeedback?.(metadata))
  }

  trackAgentCompareShown(metadata: AgentCompareMetadata): void {
    this.dispatch((provider) => provider.trackAgentCompareShown?.(metadata))
  }

  trackAgentCompareDragged(metadata: AgentCompareMetadata): void {
    this.dispatch((provider) => provider.trackAgentCompareDragged?.(metadata))
  }

  trackAgentCompareInspected(metadata: AgentCompareInspectedMetadata): void {
    this.dispatch((provider) => provider.trackAgentCompareInspected?.(metadata))
  }

  trackAgentPanelOpened(metadata: AgentPanelOpenedMetadata): void {
    this.dispatch((provider) => provider.trackAgentPanelOpened?.(metadata))
  }

  trackNewTabScreenShown(metadata: NewTabScreenShownMetadata): void {
    this.dispatch((provider) => provider.trackNewTabScreenShown?.(metadata))
  }

  trackNewTabAction(metadata: NewTabActionMetadata): void {
    this.dispatch((provider) => provider.trackNewTabAction?.(metadata))
  }

  trackAgentPanelClosed(metadata: AgentPanelClosedMetadata): void {
    this.dispatch((provider) => provider.trackAgentPanelClosed?.(metadata))
  }

  trackAgentPanelRenderStalled(
    metadata: AgentPanelRenderStalledMetadata,
  ): void {
    this.dispatch((provider) =>
      provider.trackAgentPanelRenderStalled?.(metadata),
    )
  }

  trackAgentEntryButtonClicked(
    metadata: AgentEntryButtonClickedMetadata,
  ): void {
    this.dispatch((provider) =>
      provider.trackAgentEntryButtonClicked?.(metadata),
    )
  }

  trackAgentCloseButtonClicked(): void {
    this.dispatch((provider) => provider.trackAgentCloseButtonClicked?.())
  }

  trackAgentConsentShown(metadata: AgentConsentShownMetadata): void {
    this.dispatch((provider) => provider.trackAgentConsentShown?.(metadata))
  }

  trackAgentConsentResolved(metadata: AgentConsentResolvedMetadata): void {
    this.dispatch((provider) => provider.trackAgentConsentResolved?.(metadata))
  }

  trackAgentOnboardingShown(): void {
    this.dispatch((provider) => provider.trackAgentOnboardingShown?.())
  }

  trackAgentOnboardingStep(metadata: AgentOnboardingStepMetadata): void {
    this.dispatch((provider) => provider.trackAgentOnboardingStep?.(metadata))
  }

  trackAgentMessageSent(metadata: AgentMessageSentMetadata): void {
    this.dispatch((provider) => provider.trackAgentMessageSent?.(metadata))
  }

  async trackProactiveGreetingEnrolled(
    metadata: ProactiveGreetingEnrolledMetadata,
    signal?: AbortSignal,
  ): Promise<boolean> {
    const owner = this.providers.find(
      (provider) => provider.trackProactiveGreetingEnrolled !== undefined,
    )
    try {
      const admitted = signal
        ? await owner?.trackProactiveGreetingEnrolled?.(metadata, signal)
        : await owner?.trackProactiveGreetingEnrolled?.(metadata)
      return admitted === true
    } catch (error) {
      console.error('[Telemetry] Provider dispatch failed', error)
      return false
    }
  }

  trackAgentStarterPromptClicked(
    metadata: AgentStarterPromptClickedMetadata,
  ): void {
    this.dispatch((provider) =>
      provider.trackAgentStarterPromptClicked?.(metadata),
    )
  }

  trackAgentStarterPromptPersonalization(
    metadata: AgentStarterPromptPersonalizationMetadata
  ): void {
    this.dispatch((provider) =>
      provider.trackAgentStarterPromptPersonalization?.(metadata)
    )
  }

  trackAgentFreeUseNotice(metadata: AgentFreeUseNoticeMetadata): void {
    this.dispatch((provider) => provider.trackAgentFreeUseNotice?.(metadata))
  }

  trackAgentFreeUseExposure(metadata: AgentFreeUseExposureMetadata): void {
    this.dispatch((provider) => provider.trackAgentFreeUseExposure?.(metadata))
  }

  trackAgentCreditUsageExposure(
    metadata: AgentCreditUsageExposureMetadata,
  ): void {
    this.dispatch((provider) =>
      provider.trackAgentCreditUsageExposure?.(metadata),
    )
  }

  trackAgentNodeTagged(metadata: AgentNodeTaggedMetadata): void {
    this.dispatch((provider) => provider.trackAgentNodeTagged?.(metadata))
  }

  trackAgentSkillSelected(metadata: AgentSkillSelectedMetadata): void {
    this.dispatch((provider) => provider.trackAgentSkillSelected?.(metadata))
  }

  trackAgentSkillSaved(metadata: AgentSkillSavedMetadata): void {
    this.dispatch((provider) => provider.trackAgentSkillSaved?.(metadata))
  }

  trackAgentAttachButtonClicked(
    metadata: AgentAttachButtonClickedMetadata,
  ): void {
    this.dispatch((provider) =>
      provider.trackAgentAttachButtonClicked?.(metadata),
    )
  }

  trackAgentWorkflowApplied(metadata: AgentWorkflowAppliedMetadata): void {
    this.dispatch((provider) => provider.trackAgentWorkflowApplied?.(metadata))
  }

  trackAgentGraphProjection(metadata: AgentGraphProjectionMetadata): void {
    this.dispatch((provider) => provider.trackAgentGraphProjection?.(metadata))
  }

  trackAgentError(metadata: AgentErrorMetadata): void {
    this.dispatch((provider) => provider.trackAgentError?.(metadata))
  }

  trackAgentStopClicked(metadata: AgentStopClickedMetadata): void {
    this.dispatch((provider) => provider.trackAgentStopClicked?.(metadata))
  }

  trackAgentWorkflowBound(metadata: AgentWorkflowBoundMetadata): void {
    this.dispatch((provider) => provider.trackAgentWorkflowBound?.(metadata))
  }

  trackAgentTargetUnavailable(metadata: AgentTargetUnavailableMetadata): void {
    this.dispatch((provider) =>
      provider.trackAgentTargetUnavailable?.(metadata),
    )
  }

  trackAgentRunApprovalShown(metadata: AgentRunApprovalShownMetadata): void {
    this.dispatch((provider) => provider.trackAgentRunApprovalShown?.(metadata))
  }

  trackAgentRunCostEstimateShown(
    metadata: AgentRunCostEstimateShownMetadata,
  ): void {
    this.dispatch((provider) =>
      provider.trackAgentRunCostEstimateShown?.(metadata),
    )
  }

  trackAgentRunApprovalResolved(
    metadata: AgentRunApprovalResolvedMetadata,
  ): void {
    this.dispatch((provider) =>
      provider.trackAgentRunApprovalResolved?.(metadata),
    )
  }

  trackAgentRunApprovalAnswerFailed(
    metadata: AgentRunApprovalAnswerFailedMetadata,
  ): void {
    this.dispatch((provider) =>
      provider.trackAgentRunApprovalAnswerFailed?.(metadata),
    )
  }

  trackAgentRunApprovalRecoveryAttempted(
    metadata: AgentRunApprovalRecoveryAttemptedMetadata,
  ): void {
    this.dispatch((provider) =>
      provider.trackAgentRunApprovalRecoveryAttempted?.(metadata),
    )
  }

  trackAgentRunApprovalRecoveryOutcome(
    metadata: AgentRunApprovalRecoveryOutcomeMetadata,
  ): void {
    this.dispatch((provider) =>
      provider.trackAgentRunApprovalRecoveryOutcome?.(metadata),
    )
  }

  trackAgentRunApprovalRecoverySkipped(
    metadata: AgentRunApprovalRecoverySkippedMetadata,
  ): void {
    this.dispatch((provider) =>
      provider.trackAgentRunApprovalRecoverySkipped?.(metadata),
    )
  }

  trackAgentRunModeChanged(metadata: AgentRunModeChangedMetadata): void {
    this.dispatch((provider) => provider.trackAgentRunModeChanged?.(metadata))
  }

  trackAgentThreadStarted(metadata: AgentThreadStartedMetadata): void {
    this.dispatch((provider) => provider.trackAgentThreadStarted?.(metadata))
  }

  trackAgentConsentNotOffered(metadata: AgentConsentNotOfferedMetadata): void {
    this.dispatch((provider) =>
      provider.trackAgentConsentNotOffered?.(metadata),
    )
  }

  trackAgentConsentOfferExited(
    metadata: AgentConsentOfferExitedMetadata,
  ): void {
    this.dispatch((provider) =>
      provider.trackAgentConsentOfferExited?.(metadata),
    )
  }

  trackAgentOnboardingNotShown(
    metadata: AgentOnboardingNotShownMetadata,
  ): void {
    this.dispatch((provider) =>
      provider.trackAgentOnboardingNotShown?.(metadata),
    )
  }

  trackFirstRunScreenDismissed(
    metadata: FirstRunScreenDismissedMetadata,
  ): void {
    this.dispatch((provider) =>
      provider.trackFirstRunScreenDismissed?.(metadata),
    )
  }

  trackAgentSendGated(metadata: AgentSendGatedMetadata): void {
    this.dispatch((provider) => provider.trackAgentSendGated?.(metadata))
  }

  trackWidgetFavoriteToggled(metadata: WidgetFavoriteToggledMetadata): void {
    this.dispatch((provider) => provider.trackWidgetFavoriteToggled?.(metadata))
  }

  trackPromptEditorExposure(metadata: PromptEditorExposureMetadata): void {
    this.dispatch((provider) => provider.trackPromptEditorExposure?.(metadata))
  }

  trackPromptEditorOpened(metadata: PromptEditorOpenedMetadata): void {
    this.dispatch((provider) => provider.trackPromptEditorOpened?.(metadata))
  }

  trackPromptEditorClosed(metadata: PromptEditorClosedMetadata): void {
    this.dispatch((provider) => provider.trackPromptEditorClosed?.(metadata))
  }

  trackNamedValuesShadowDiffMismatch(
    metadata: NamedValuesShadowDiffMismatchMetadata,
  ): void {
    this.dispatch((provider) =>
      provider.trackNamedValuesShadowDiffMismatch?.(metadata),
    )
  }

  trackNamedValuesShadowDiffSummary(
    metadata: NamedValuesShadowDiffSummaryMetadata,
  ): void {
    this.dispatch((provider) =>
      provider.trackNamedValuesShadowDiffSummary?.(metadata),
    )
  }

  trackLinkDedupDrop(metadata: LinkDedupDropMetadata): void {
    this.dispatch((provider) => provider.trackLinkDedupDrop?.(metadata))
  }

  trackPageView(pageName: string, properties?: PageViewMetadata): void {
    this.dispatch((provider) => provider.trackPageView?.(pageName, properties))
  }

  trackFetchTimeout(metadata: FetchTimeoutMetadata): void {
    this.dispatch((provider) => provider.trackFetchTimeout?.(metadata))
  }

  trackFetchStatusRetry(metadata: FetchStatusRetryMetadata): void {
    this.dispatch((provider) => provider.trackFetchStatusRetry?.(metadata))
  }

  trackUnroutableJobFrame(metadata: UnroutableJobFrameMetadata): void {
    this.dispatch((provider) => provider.trackUnroutableJobFrame?.(metadata))
  }
}
