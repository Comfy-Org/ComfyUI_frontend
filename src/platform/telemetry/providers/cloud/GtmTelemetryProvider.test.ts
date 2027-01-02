import { beforeEach, describe, expect, it } from 'vitest'

import { GtmTelemetryProvider } from './GtmTelemetryProvider'
import type { AdvertisingConsent } from './GtmTelemetryProvider'

function createInitializedProvider(
  consent: AdvertisingConsent = 'denied',
): GtmTelemetryProvider {
  window.__CONFIG__ = { gtm_container_id: 'GTM-TEST123' }
  return new GtmTelemetryProvider(consent)
}

function lastDataLayerEntry(): Record<string, unknown> | undefined {
  return window.dataLayer?.at(-1)
}

describe('GtmTelemetryProvider', () => {
  beforeEach(() => {
    window.__CONFIG__ = {}
    window.dataLayer = undefined
    window.gtag = undefined
    document.head.innerHTML = ''
  })

  it('queues denied advertising consent before the first GTM event', () => {
    window.__CONFIG__ = {
      gtm_container_id: 'GTM-TEST123',
    }

    new GtmTelemetryProvider()

    const gtmScript = document.querySelector(
      'script[src="https://www.googletagmanager.com/gtm.js?id=GTM-TEST123"]',
    )

    expect(gtmScript).not.toBeNull()
    expect(window.dataLayer?.[0]).toMatchObject({
      0: 'consent',
      1: 'default',
      2: {
        ad_storage: 'denied',
        ad_user_data: 'denied',
        ad_personalization: 'denied',
      },
    })
    expect(window.dataLayer?.[0]?.[2]).not.toHaveProperty('analytics_storage')
    expect(window.dataLayer?.[1]).toMatchObject({
      0: 'set',
      1: 'ads_data_redaction',
      2: true,
    })
    expect(window.dataLayer?.[2]).toMatchObject({
      event: 'gtm.js',
    })
  })

  it('bootstraps gtag when a GA measurement id exists', () => {
    window.__CONFIG__ = {
      ga_measurement_id: 'G-TEST123',
    }

    new GtmTelemetryProvider()

    const gtagScript = document.querySelector(
      'script[src="https://www.googletagmanager.com/gtag/js?id=G-TEST123"]',
    )
    expect(gtagScript).not.toBeNull()
    expect(typeof window.gtag).toBe('function')
    expect(window.dataLayer?.[0]).toMatchObject({
      0: 'consent',
      1: 'default',
      2: { ad_storage: 'denied' },
    })
    expect(window.dataLayer?.[2]?.[0]).toBe('js')
    expect(window.dataLayer?.[3]).toMatchObject({
      0: 'config',
      1: 'G-TEST123',
      2: {
        send_page_view: false,
      },
    })
  })

  it('does not inject duplicate gtag scripts across repeated init', () => {
    window.__CONFIG__ = {
      ga_measurement_id: 'G-TEST123',
    }

    new GtmTelemetryProvider()
    new GtmTelemetryProvider()

    const gtagScripts = document.querySelectorAll(
      'script[src="https://www.googletagmanager.com/gtag/js?id=G-TEST123"]',
    )

    expect(gtagScripts).toHaveLength(1)
  })

  describe('event dispatch', () => {
    it('pushes subscription modal as view_promotion', () => {
      const provider = createInitializedProvider()
      provider.trackSubscription('modal_opened')
      expect(lastDataLayerEntry()).toMatchObject({ event: 'view_promotion' })
    })

    it('forwards the refusal type with the subscription modal push', () => {
      const provider = createInitializedProvider()
      provider.trackSubscription('modal_opened', {
        reason: 'subscription_required',
        refusal_type: 'CLOUD_SUBSCRIPTION_REQUIRED',
      })
      expect(lastDataLayerEntry()).toMatchObject({
        refusal_type: 'CLOUD_SUBSCRIPTION_REQUIRED',
      })
    })

    it('keeps the selected workspace out of the subscription modal push', () => {
      const provider = createInitializedProvider()
      provider.trackSubscription('modal_opened', {
        current_tier: 'free',
        reason: 'subscribe_to_run',
        workspace_id: 'owner-personal-team-plan',
        workspace_type: 'personal',
        workspace_role: 'member',
        workspace_tier: 'TEAM',
        auth_rail: 'web_session',
      })
      expect(lastDataLayerEntry()).toEqual({
        event: 'view_promotion',
        current_tier: 'free',
        reason: 'subscribe_to_run',
      })
    })

    it('pushes subscribe click as select_promotion', () => {
      const provider = createInitializedProvider()
      provider.trackSubscription('subscribe_clicked')
      expect(lastDataLayerEntry()).toMatchObject({ event: 'select_promotion' })
    })

    it('pushes subscription_success for subscription activation', () => {
      const provider = createInitializedProvider()
      provider.trackMonthlySubscriptionSucceeded()
      expect(lastDataLayerEntry()).toMatchObject({
        event: 'subscription_success',
      })
    })

    it('pushes subscription_success metadata with ecommerce reset', () => {
      const provider = createInitializedProvider()

      provider.trackMonthlySubscriptionSucceeded({
        checkout_attempt_id: 'attempt-123',
        tier: 'creator',
        cycle: 'yearly',
        checkout_type: 'new',
        value: 336,
        currency: 'USD',
        ecommerce: {
          currency: 'USD',
          value: 336,
          items: [
            {
              item_name: 'creator',
              item_category: 'subscription',
              item_variant: 'yearly',
              price: 336,
              quantity: 1,
            },
          ],
        },
      })

      const dataLayer = window.dataLayer as Record<string, unknown>[]

      expect(dataLayer[dataLayer.length - 2]).toMatchObject({ ecommerce: null })
      expect(lastDataLayerEntry()).toMatchObject({
        event: 'subscription_success',
        checkout_attempt_id: 'attempt-123',
        value: 336,
      })
    })

    it('does not reset ecommerce when GTM is not initialized', () => {
      window.__CONFIG__ = {
        ga_measurement_id: 'G-TEST123',
      }

      const provider = new GtmTelemetryProvider()

      provider.trackMonthlySubscriptionSucceeded({
        checkout_attempt_id: 'attempt-123',
        tier: 'creator',
        cycle: 'yearly',
        checkout_type: 'new',
        value: 336,
        currency: 'USD',
        ecommerce: {
          currency: 'USD',
          value: 336,
          items: [
            {
              item_name: 'creator',
              item_category: 'subscription',
              item_variant: 'yearly',
              price: 336,
              quantity: 1,
            },
          ],
        },
      })

      const dataLayer = window.dataLayer as unknown[]

      expect(
        dataLayer.some(
          (entry) =>
            typeof entry === 'object' &&
            entry !== null &&
            'ecommerce' in (entry as Record<string, unknown>),
        ),
      ).toBe(false)
      expect(
        dataLayer.some(
          (entry) =>
            typeof entry === 'object' &&
            entry !== null &&
            (entry as Record<string, unknown>).event === 'subscription_success',
        ),
      ).toBe(false)
    })

    it('pushes run_workflow with trigger_source', () => {
      const provider = createInitializedProvider()
      provider.trackRunButton({
        subscribe_to_run: false,
        workflow_type: 'custom',
        workflow_name: 'untitled',
        custom_node_count: 0,
        total_node_count: 0,
        subgraph_count: 0,
        has_api_nodes: false,
        api_node_names: [],
        has_toolkit_nodes: false,
        toolkit_node_names: [],
        trigger_source: 'button',
        view_mode: 'app',
        is_app_mode: true,
        dock_state: 'floating',
        agent_panel_open: true,
      })
      expect(lastDataLayerEntry()).toMatchObject({
        event: 'run_workflow',
        trigger_source: 'button',
        subscribe_to_run: false,
        view_mode: 'app',
        is_app_mode: true,
        dock_state: 'floating',
        agent_panel_open: true,
      })
    })

    it('pushes execution_error with truncated error', () => {
      const provider = createInitializedProvider()
      const longError = 'x'.repeat(200)
      provider.trackExecutionError({
        jobId: 'job-1',
        nodeType: 'KSampler',
        error: longError,
      })
      const entry = lastDataLayerEntry()
      expect(entry).toMatchObject({
        event: 'execution_error',
        node_type: 'KSampler',
      })
      expect(entry!.error as string).toHaveLength(100)
    })

    it('pushes execution_start', () => {
      const provider = createInitializedProvider()
      provider.trackWorkflowExecution()
      expect(lastDataLayerEntry()).toMatchObject({
        event: 'execution_start',
      })
    })

    it('pushes execution_success with job_id', () => {
      const provider = createInitializedProvider()
      provider.trackExecutionSuccess({ jobId: 'job-1' })
      expect(lastDataLayerEntry()).toMatchObject({
        event: 'execution_success',
        job_id: 'job-1',
      })
    })

    it('pushes select_content for template events', () => {
      const provider = createInitializedProvider()
      provider.trackTemplate({
        workflow_name: 'flux-dev',
        template_category: 'image-gen',
      })
      expect(lastDataLayerEntry()).toMatchObject({
        event: 'select_content',
        content_type: 'template',
        workflow_name: 'flux-dev',
        template_category: 'image-gen',
      })
    })

    it('pushes survey_opened for survey opened stage', () => {
      const provider = createInitializedProvider()
      provider.trackSurvey('opened')
      expect(lastDataLayerEntry()).toMatchObject({ event: 'survey_opened' })
    })

    it('pushes survey_submitted with responses', () => {
      const provider = createInitializedProvider()
      provider.trackSurvey('submitted', {
        familiarity: 'expert',
        industry: 'gaming',
      })
      expect(lastDataLayerEntry()).toMatchObject({
        event: 'survey_submitted',
        familiarity: 'expert',
        industry: 'gaming',
      })
    })

    it('pushes email_verify_opened for opened stage', () => {
      const provider = createInitializedProvider()
      provider.trackEmailVerification('opened')
      expect(lastDataLayerEntry()).toMatchObject({
        event: 'email_verify_opened',
      })
    })

    it('pushes email_verify_completed for completed stage', () => {
      const provider = createInitializedProvider()
      provider.trackEmailVerification('completed')
      expect(lastDataLayerEntry()).toMatchObject({
        event: 'email_verify_completed',
      })
    })

    it('pushes search for node search (GA4 recommended)', () => {
      const provider = createInitializedProvider()
      provider.trackNodeSearch({ query: 'KSampler' })
      expect(lastDataLayerEntry()).toMatchObject({
        event: 'search',
        search_term: 'KSampler',
      })
    })

    it('pushes select_item for node search result (GA4 recommended)', () => {
      const provider = createInitializedProvider()
      provider.trackNodeSearchResultSelected({
        node_type: 'KSampler',
        last_query: 'sampler',
      })
      expect(lastDataLayerEntry()).toMatchObject({
        event: 'select_item',
        item_id: 'KSampler',
        search_term: 'sampler',
      })
    })

    it('pushes setting_changed with setting_id', () => {
      const provider = createInitializedProvider()
      provider.trackSettingChanged({ setting_id: 'theme' })
      expect(lastDataLayerEntry()).toMatchObject({
        event: 'setting_changed',
        setting_id: 'theme',
      })
    })

    it('pushes workflow_created with metadata', () => {
      const provider = createInitializedProvider()
      provider.trackWorkflowCreated({
        workflow_type: 'blank',
        previous_workflow_had_nodes: true,
      })
      expect(lastDataLayerEntry()).toMatchObject({
        event: 'workflow_created',
        workflow_type: 'blank',
        previous_workflow_had_nodes: true,
      })
    })

    it('pushes share_flow with step and source', () => {
      const provider = createInitializedProvider()
      provider.trackShareFlow({
        step: 'link_copied',
        source: 'app_mode',
        view_mode: 'app',
        is_app_mode: true,
        share_id: 'share-1',
      })
      expect(lastDataLayerEntry()).toMatchObject({
        event: 'share_flow',
        step: 'link_copied',
        source: 'app_mode',
        view_mode: 'app',
        is_app_mode: true,
      })
      expect(lastDataLayerEntry()).not.toHaveProperty('share_id')
    })

    it('pushes page_visibility with the agent panel state', () => {
      const provider = createInitializedProvider()
      provider.trackPageVisibilityChanged({
        visibility_state: 'hidden',
        agent_panel_open: true,
      })
      expect(lastDataLayerEntry()).toMatchObject({
        event: 'page_visibility',
        visibility_state: 'hidden',
        agent_panel_open: true,
      })
    })

    it('pushes ui_button_click with element_group', () => {
      const provider = createInitializedProvider()
      provider.trackUiButtonClicked({
        button_id: 'sidebar_settings_button_clicked',
        element_group: 'sidebar',
      })
      expect(lastDataLayerEntry()).toMatchObject({
        event: 'ui_button_click',
        button_id: 'sidebar_settings_button_clicked',
        element_group: 'sidebar',
      })
    })

    it('omits share_id from workflow import events', () => {
      const provider = createInitializedProvider()
      provider.trackWorkflowImported({
        missing_node_count: 0,
        missing_node_types: [],
        open_source: 'shared_url',
        share_id: 'share-1',
      })

      expect(lastDataLayerEntry()).toMatchObject({
        event: 'workflow_import',
        open_source: 'shared_url',
      })
      expect(lastDataLayerEntry()).not.toHaveProperty('share_id')
    })

    it('keeps the analytics event without the advertising email by default', () => {
      const provider = createInitializedProvider()
      provider.trackAuth({
        method: 'email',
        is_new_user: false,
        user_id: 'uid-123',
        email: 'test@example.com',
      })
      expect(lastDataLayerEntry()).toEqual({
        event: 'login',
        method: 'email',
        user_id: 'uid-123',
      })
      expect(JSON.stringify(window.dataLayer)).not.toContain('test@example.com')
    })

    it('pushes normalized email inside the auth event payload with advertising consent', () => {
      const provider = createInitializedProvider('granted')

      provider.trackAuth({
        method: 'email',
        is_new_user: true,
        user_id: 'uid-123',
        email: '  Test@Example.com  ',
        share_id: 'share-1',
      })

      const dl = window.dataLayer ?? []
      const authEvent = dl.find((entry) => entry.event === 'sign_up')
      expect(authEvent).toMatchObject({
        event: 'sign_up',
        method: 'email',
        user_id: 'uid-123',
        user_data: {
          email: 'test@example.com',
        },
      })
      expect(authEvent).not.toHaveProperty('share_id')
      expect(
        dl.some((entry) => 'user_data' in entry && !('event' in entry)),
      ).toBe(false)
    })

    it('omits user_data when email is absent', () => {
      const provider = createInitializedProvider('granted')

      provider.trackAuth({
        method: 'google',
        is_new_user: false,
        user_id: 'uid-456',
      })

      expect(lastDataLayerEntry()).toMatchObject({
        event: 'login',
        method: 'google',
        user_id: 'uid-456',
      })
      expect(lastDataLayerEntry()).not.toHaveProperty('user_data')
    })

    it('does not push events when not initialized', () => {
      window.__CONFIG__ = {}
      const provider = new GtmTelemetryProvider()
      provider.trackSubscription('modal_opened')
      expect(window.dataLayer).toBeUndefined()
    })
  })
})
