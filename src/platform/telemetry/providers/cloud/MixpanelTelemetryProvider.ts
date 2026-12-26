import { CHECKOUT_JOURNEY_EVENT_NAME_BY_PHASE } from '@comfyorg/account-core/billing'
import { redactInviteTokens } from '@comfyorg/shared-frontend-utils/piiUtil'
import { redactInviteToken } from '@comfyorg/shared-frontend-utils/telemetry'
import { reportError } from '@comfyorg/telemetry/reportError'
import type {
  AuthMetadata,
  CreditTopupMetadata,
  DefaultViewSetMetadata,
  EnterLinearMetadata,
  FetchTimeoutMetadata,
  HelpCenterClosedMetadata,
  HelpCenterOpenedMetadata,
  HelpResourceClickedMetadata,
  NodeSearchMetadata,
  NodeSearchResultMetadata,
  OnboardingTourMetadata,
  OnboardingTourStage,
  PageVisibilityMetadata,
  RunButtonProperties,
  SettingChangedMetadata,
  ShareFlowMetadata,
  ShellLayoutMetadata,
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
  WorkflowCreatedMetadata,
  WorkflowImportMetadata,
  WorkflowSavedMetadata,
  WorkspaceInviteMetadata,
} from '@comfyorg/telemetry/types'
import {
  OnboardingTourEvents,
  TelemetryEvents,
} from '@comfyorg/telemetry/types'
import { omit } from 'es-toolkit'
import type { BeforeSendHookPayload, OverridedMixpanel } from 'mixpanel-browser'
import { watch } from 'vue'

import { useCurrentUser } from '@/platform/auth/composables/useCurrentUser'
import { useRemoteConfigStore } from '@/platform/remoteConfig/remoteConfigStore'
import type { RemoteConfig } from '@/platform/remoteConfig/types'
import { whenStoresReady } from '@/platform/telemetry/storeReadiness'
import { normalizeSurveyResponses } from '@/platform/telemetry/utils/surveyNormalization'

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

function registerRedactedPage(mixpanel: OverridedMixpanel) {
  const initialReferrer: string =
    mixpanel.get_property('$initial_referrer') ??
    (document.referrer || '$direct')
  mixpanel.register({ $initial_referrer: redactInviteToken(initialReferrer) })
  mixpanel.register(
    {
      $current_url: redactInviteToken(window.location.href),
      $referrer: redactInviteToken(document.referrer) || undefined,
    },
    { persistent: false },
  )
}

function createInviteTokenRedactionHooks(mixpanel: OverridedMixpanel) {
  return {
    before_identify: (distinctId: string) => {
      registerRedactedPage(mixpanel)
      return distinctId
    },
    before_track: (eventName: string, properties: Record<string, unknown>) => {
      registerRedactedPage(mixpanel)
      const redacted = { ...properties }
      redactInviteTokens(redacted)
      return [eventName, redacted]
    },
    before_send_events: (event: BeforeSendHookPayload) => {
      redactInviteTokens(event.properties)
      return event
    },
    before_send_people: (update: {
      $set?: Record<string, unknown>
      $set_once?: Record<string, unknown>
    }) => {
      redactInviteTokens(update.$set)
      redactInviteTokens(update.$set_once)
      return update
    },
  }
}

/**
 * Mixpanel Telemetry Provider - Cloud Build Implementation
 *
 * CRITICAL: OSS Build Safety
 * This provider integrates with Mixpanel for cloud telemetry tracking.
 * Entire file is tree-shaken away in OSS builds (DISTRIBUTION unset).
 *
 * To verify OSS builds exclude this code:
 * 1. `DISTRIBUTION= pnpm build` (OSS build)
 * 2. `grep -RinE --include='*.js' 'trackWorkflow|trackEvent|mixpanel' dist/` (should find nothing)
 * 3. Check dist/assets/*.js files contain no tracking code
 */
export class MixpanelTelemetryProvider implements TelemetryProvider {
  private isEnabled = true
  private mixpanel: OverridedMixpanel | null = null
  private eventQueue: QueuedEvent[] = []
  private isInitialized = false
  private disabledEvents = new Set<TelemetryEventName>(DEFAULT_DISABLED_EVENTS)

  constructor() {
    const remoteConfigStore = useRemoteConfigStore()
    watch(
      () => remoteConfigStore.config,
      (config) => {
        this.configureDisabledEvents(config)
      },
      { immediate: true },
    )
    const token = window.__CONFIG__?.mixpanel_token

    if (token) {
      try {
        // Dynamic import to avoid bundling mixpanel in OSS builds
        void import('mixpanel-browser')
          .then((mixpanelModule) => {
            this.mixpanel = mixpanelModule.default
            this.mixpanel.init(token, {
              debug: import.meta.env.DEV,
              track_pageview: true,
              api_host: 'https://mp.comfy.org',
              cross_subdomain_cookie: true,
              persistence: 'cookie',
              hooks: createInviteTokenRedactionHooks(this.mixpanel),
              loaded: () => {
                this.isInitialized = true
                this.flushEventQueue() // flush events that were queued while initializing
                void whenStoresReady()
                  .then(() => {
                    useCurrentUser().onUserResolved((user) => {
                      if (this.mixpanel && user.id) {
                        this.mixpanel.identify(user.id)
                      }
                    })
                  })
                  .catch((error) => {
                    reportError(error, {
                      surface: 'platform',
                      errorType: 'mixpanel_user_identification_failure',
                    })
                  })
              },
            })
          })
          .catch((error) => {
            console.error('Failed to load Mixpanel:', error)
            this.isEnabled = false
          })
      } catch (error) {
        console.error('Failed to initialize Mixpanel:', error)
        this.isEnabled = false
      }
    } else {
      console.warn('Mixpanel token not provided in runtime config')
      this.isEnabled = false
    }
  }

  private flushEventQueue(): void {
    if (!this.isInitialized || !this.mixpanel) {
      return
    }

    while (this.eventQueue.length > 0) {
      const event = this.eventQueue.shift()!
      try {
        this.mixpanel.track(event.eventName, event.properties || {})
      } catch (error) {
        console.error('Failed to track queued event:', error)
      }
    }
  }

  private trackEvent(
    eventName: TelemetryEventName,
    properties?: TelemetryEventProperties,
  ): void {
    if (!this.isEnabled) {
      return
    }

    if (this.disabledEvents.has(eventName)) {
      return
    }

    const event: QueuedEvent = { eventName, properties }

    if (this.isInitialized && this.mixpanel) {
      // Mixpanel is ready, track immediately
      try {
        this.mixpanel.track(eventName, properties || {})
      } catch (error) {
        console.error('Failed to track event:', error)
      }
    } else {
      // Mixpanel not ready yet, queue the event
      this.eventQueue.push(event)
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

  trackSignupOpened(): void {
    this.trackEvent(TelemetryEvents.USER_SIGN_UP_OPENED)
  }

  trackAuth(metadata: AuthMetadata): void {
    this.trackEvent(
      TelemetryEvents.USER_AUTH_COMPLETED,
      omit(metadata, ['share_id']),
    )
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

  trackAddApiCreditButtonClicked(): void {
    this.trackEvent(TelemetryEvents.ADD_API_CREDIT_BUTTON_CLICKED)
  }

  trackMonthlySubscriptionSucceeded(
    metadata?: SubscriptionSuccessMetadata,
  ): void {
    this.trackEvent(TelemetryEvents.MONTHLY_SUBSCRIPTION_SUCCEEDED, metadata)
  }

  /**
   * Track when a user completes a subscription cancellation flow.
   * Fired after we detect the backend reports `is_active: false` and the UI stops polling.
   */
  trackMonthlySubscriptionCancelled(): void {
    this.trackEvent(TelemetryEvents.MONTHLY_SUBSCRIPTION_CANCELLED)
  }

  trackApiCreditTopupButtonPurchaseClicked(amount: number): void {
    const metadata: CreditTopupMetadata = {
      credit_amount: amount,
    }
    this.trackEvent(
      TelemetryEvents.API_CREDIT_TOPUP_BUTTON_PURCHASE_CLICKED,
      metadata,
    )
  }

  trackApiCreditTopupSucceeded(): void {
    this.trackEvent(TelemetryEvents.API_CREDIT_TOPUP_SUCCEEDED)
  }

  trackWorkspaceInviteSent(metadata: WorkspaceInviteMetadata): void {
    this.trackEvent(TelemetryEvents.WORKSPACE_INVITE_SENT, metadata)
  }

  trackRunButton(properties: RunButtonProperties): void {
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

    // Apply normalization to survey responses
    const normalizedResponses = responses
      ? normalizeSurveyResponses(responses)
      : undefined

    this.trackEvent(eventName, normalizedResponses)

    // If this is a survey submission, also set user properties with normalized data
    if (stage === 'submitted' && normalizedResponses && this.mixpanel) {
      try {
        this.mixpanel.people.set(normalizedResponses)
      } catch (error) {
        console.error('Failed to set survey user properties:', error)
      }
    }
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
    this.trackEvent(
      TelemetryEvents.WORKFLOW_IMPORTED,
      omit(metadata, ['share_id', 'search_id', 'search_session_id']),
    )
  }

  trackWorkflowOpened(metadata: WorkflowImportMetadata): void {
    this.trackEvent(
      TelemetryEvents.WORKFLOW_OPENED,
      omit(metadata, ['share_id', 'search_id', 'search_session_id']),
    )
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
    this.trackEvent(TelemetryEvents.SHARE_FLOW, omit(metadata, ['share_id']))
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

  trackSettingChanged(metadata: SettingChangedMetadata): void {
    this.trackEvent(TelemetryEvents.SETTING_CHANGED, metadata)
  }

  trackUiButtonClicked(metadata: UiButtonClickMetadata): void {
    this.trackEvent(TelemetryEvents.UI_BUTTON_CLICKED, metadata)
  }

  trackFetchTimeout(metadata: FetchTimeoutMetadata): void {
    this.trackEvent(TelemetryEvents.FETCH_TIMEOUT, metadata)
  }
}
