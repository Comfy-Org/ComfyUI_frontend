import {
  zAgentPostMessageRequest,
  zGlobalSettingValue
} from '@comfyorg/ingest-types/zod'
import type { Page, Route, WebSocketRoute } from '@playwright/test'

import type {
  BillingStatusResponse,
  DocSubscribedFrame,
  GlobalSetting,
  WorkflowListResponse
} from '@comfyorg/ingest-types'

import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import { comfyPageFixture } from '@e2e/fixtures/ComfyPage'

import type { UserDataFullInfo } from '@comfyorg/api-client/types'
import type { RemoteConfig } from '@/platform/remoteConfig/types'
import { AGENT_CONSENT_SETTING_ID } from '@/platform/settings/constants/agent'
import { DOC_PROTOCOL_VERSION } from '@/workbench/extensions/agent/crdt/docFrameClient'
import type { PermanentDocSubscribeRefusalCode } from '@/workbench/extensions/agent/crdt/docFrameCodes'
import type {
  AgentCancelAccepted,
  AgentTurnAccepted,
  AgentWsEvent
} from '@/workbench/extensions/agent/schemas/agentApiSchema'
import {
  zAgentAdmissionError,
  zAgentWsEvent
} from '@/workbench/extensions/agent/schemas/agentApiSchema'

import { mockAgentIdentity } from '@e2e/fixtures/agentSocket'
import type { HostFrame } from '@e2e/fixtures/agentConversationHostDoc'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { emptyAgentThreadList } from '@e2e/fixtures/data/agent/agentThreadList'
import { mockAgentSavedWorkflowSidebarFile } from '@e2e/fixtures/helpers/agentSavedWorkflowSidebarFile'
import { mockBilling } from '@e2e/fixtures/utils/cloudBillingMocks'
import { mockCloudBootRoutes } from '@e2e/fixtures/utils/cloudBootMocks'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import type { NodeReference } from '@e2e/fixtures/utils/litegraphUtils'
import { assetPath } from '@e2e/fixtures/utils/paths'

const THREAD_ID = 'd4c016c4-3b8c-44cf-97de-1ae27e43e718'
const TURN_ID = '3818ba00-d772-4a3f-98c1-9312725b577d'
export const AGENT_COACH_SEEN_KEY =
  'Comfy.AgentPanel.onboarded.test-user-e2e.ws-personal'
/** The cloud workflow id a turn ack binds the posting tab to. */
export const WORKFLOW_ID = 'a81718a4-02ae-41e6-ae85-c33b7bb880f6'

const TURN_ACCEPTED: AgentTurnAccepted = {
  message_id: TURN_ID,
  thread_id: THREAD_ID,
  workflow_id: WORKFLOW_ID
}

const CANCEL_ACCEPTED: AgentCancelAccepted = { status: 'cancelling' }

export function pushAgentEvent(ws: WebSocketRoute, event: AgentWsEvent): void {
  ws.send(JSON.stringify(event))
}

export function pushTurnEvent(
  ws: WebSocketRoute,
  event: AgentWsEvent,
  messageId: string
): void {
  pushAgentEvent(
    ws,
    zAgentWsEvent.parse({
      ...event,
      data: { ...event.data, message_id: messageId }
    })
  )
}

export function pushThinking(
  ws: WebSocketRoute,
  delta: string,
  messageId = TURN_ID
): void {
  pushAgentEvent(ws, {
    type: 'agent_thinking',
    data: { delta, message_id: messageId, thread_id: THREAD_ID }
  })
}

export function pushDelta(
  ws: WebSocketRoute,
  delta: string,
  messageId = TURN_ID
): void {
  pushAgentEvent(ws, {
    type: 'agent_message_delta',
    data: { delta, message_id: messageId, thread_id: THREAD_ID }
  })
}

export function toolCallEvent(
  toolCallId: string,
  toolName: string,
  status: 'running' | 'success' | 'error',
  skill?: string
): AgentWsEvent {
  return {
    type: 'agent_tool_call',
    data: {
      tool_call_id: toolCallId,
      tool_name: toolName,
      status,
      message_id: TURN_ID,
      thread_id: THREAD_ID,
      ...(skill === undefined ? {} : { skill })
    }
  }
}

export function pushHostFrames(
  ws: WebSocketRoute,
  frames: readonly HostFrame[]
): void {
  for (const frame of frames) ws.send(JSON.stringify(frame))
}

export function refuseDocSubscribePermanently(
  ws: WebSocketRoute,
  code: PermanentDocSubscribeRefusalCode = 'schema_version_mismatch',
  message?: string
): void {
  const frame = {
    type: 'doc_subscribed',
    data: {
      v: DOC_PROTOCOL_VERSION,
      workflow_id: WORKFLOW_ID,
      ok: false,
      code,
      message
    }
  } satisfies DocSubscribedFrame
  ws.send(JSON.stringify(frame))
}

const FUNDED_BILLING_STATUS = {
  billing_rail: 'stripe',
  billing_status: 'paid',
  has_funds: true,
  is_active: true,
  max_seats: 1,
  occupied_seats: 1,
  scoped_effective_has_funds: { agent: true },
  scoped_has_funds: { agent: true },
  scheduled_change: null,
  next_charge: null,
  subscription_duration: 'MONTHLY',
  subscription_status: 'active',
  subscription_tier: 'STANDARD',
  ended_at: null,
  team_credit_stop: null
} satisfies BillingStatusResponse

export type AgentFundingState = 'funded' | 'exhausted' | 'scopedExhausted'

type HeldBillingRefresh = {
  entered: Promise<void>
  completed: Promise<void>
  release: () => void
}

type DeferredGate = {
  promise: Promise<void>
  release: () => void
}

function createDeferredGate(): DeferredGate {
  let release: (value?: void | PromiseLike<void>) => void = () => {
    throw new Error('Deferred gate was released before initialization')
  }
  const promise = new Promise<void>((resolve) => {
    release = resolve
  })
  return { promise, release: () => release() }
}

class AgentBillingFixture {
  private status: BillingStatusResponse = FUNDED_BILLING_STATUS
  private available = true
  private initialStatusResponse = createDeferredGate()
  private initialStatusResponseCompleted = false
  private statusRequests = 0
  private heldRefresh:
    | {
        entered: DeferredGate
        completed: DeferredGate
        request: DeferredGate
        requestEntered: boolean
      }
    | undefined

  setFundingState(state: AgentFundingState): void {
    switch (state) {
      case 'funded':
        this.status = FUNDED_BILLING_STATUS
        break
      case 'exhausted':
        this.status = {
          ...FUNDED_BILLING_STATUS,
          has_funds: false,
          scoped_effective_has_funds: { agent: false },
          scoped_has_funds: { agent: false }
        }
        break
      case 'scopedExhausted':
        this.status = {
          ...FUNDED_BILLING_STATUS,
          scoped_has_funds: { agent: false }
        }
        break
      default:
        state satisfies never
    }
  }

  failSubsequentRefreshes(): void {
    this.available = false
  }

  resumeRefreshes(): void {
    this.available = true
  }

  get statusRequestCount(): number {
    return this.statusRequests
  }

  waitForInitialStatusResponse(): Promise<void> {
    return this.initialStatusResponse.promise
  }

  private completeInitialStatusResponse(): void {
    if (this.initialStatusResponseCompleted) return
    this.initialStatusResponseCompleted = true
    this.initialStatusResponse.release()
  }

  holdNextFundedRefresh(): HeldBillingRefresh {
    const heldRefresh: NonNullable<AgentBillingFixture['heldRefresh']> = {
      entered: createDeferredGate(),
      completed: createDeferredGate(),
      request: createDeferredGate(),
      requestEntered: false
    }
    this.heldRefresh = heldRefresh

    return {
      entered: heldRefresh.entered.promise,
      completed: heldRefresh.completed.promise,
      release: () => {
        if (!heldRefresh.requestEntered) {
          throw new Error('Funded billing refresh has not entered the fixture')
        }
        heldRefresh.request.release()
      }
    }
  }

  async fulfillStatus(route: Route): Promise<void> {
    this.statusRequests++
    if (!this.available) {
      await route.fulfill({ status: 503 })
      this.completeInitialStatusResponse()
      return
    }
    const response = this.status
    const heldRefresh = this.heldRefresh
    let completedHeldRefresh: typeof heldRefresh
    if (heldRefresh && response.scoped_effective_has_funds?.agent) {
      this.heldRefresh = undefined
      completedHeldRefresh = heldRefresh
      heldRefresh.requestEntered = true
      heldRefresh.entered.release()
      await heldRefresh.request.promise
    }
    await route.fulfill(jsonRoute(response))
    this.completeInitialStatusResponse()
    completedHeldRefresh?.completed.release()
  }
}

export const FUNDS_UNAVAILABLE_MESSAGE =
  'Billing status is temporarily unavailable; please retry.'
const FUNDS_UNAVAILABLE = zAgentAdmissionError.parse({
  error: {
    message: FUNDS_UNAVAILABLE_MESSAGE,
    reason: 'funds_unavailable',
    type: 'SERVICE_UNAVAILABLE'
  }
})

export const THINKING_TEXT =
  "I'll set the positive prompt to your red fox scene."

export function thinkingEvent(delta: string): AgentWsEvent {
  return {
    type: 'agent_thinking',
    data: { delta, message_id: TURN_ID, thread_id: THREAD_ID }
  }
}

export const THINKING_EVENT = thinkingEvent(THINKING_TEXT)

export const TOOL_CALL_EVENT: AgentWsEvent = {
  type: 'agent_tool_call',
  data: {
    tool_call_id: 'call-set-widget',
    tool_name: 'set_widget',
    status: 'success',
    duration_ms: 1300,
    message_id: TURN_ID,
    thread_id: THREAD_ID
  }
}

export const INTERMEDIATE_MESSAGE_EVENT: AgentWsEvent = {
  type: 'agent_message_delta',
  data: {
    delta: 'The first graph edit is complete. I will check the remaining work.',
    message_id: TURN_ID,
    thread_id: THREAD_ID
  }
}

export const RESUMED_THINKING_EVENT: AgentWsEvent = {
  type: 'agent_thinking',
  data: {
    delta: 'Checking the remaining edits.',
    message_id: TURN_ID,
    thread_id: THREAD_ID
  }
}

export const OPEN_TAB_TOOL_EVENT: AgentWsEvent = {
  type: 'agent_tool_call',
  data: {
    tool_call_id: 'call-new-tab',
    tool_name: 'new_tab',
    status: 'success',
    duration_ms: 500,
    message_id: TURN_ID,
    thread_id: THREAD_ID
  }
}

export const RUNNING_OPEN_TAB_TOOL_EVENT: AgentWsEvent = {
  type: 'agent_tool_call',
  data: {
    tool_call_id: 'call-new-tab',
    tool_name: 'new_tab',
    status: 'running',
    message_id: TURN_ID,
    thread_id: THREAD_ID
  }
}

export const RUNNING_RUN_TOOL_EVENT: AgentWsEvent = {
  type: 'agent_tool_call',
  data: {
    tool_call_id: 'call-run',
    tool_name: 'run',
    status: 'running',
    message_id: TURN_ID,
    thread_id: THREAD_ID
  }
}

export const RESIZE_IMAGE_TOOL_EVENT: AgentWsEvent = {
  type: 'agent_tool_call',
  data: {
    tool_call_id: 'call-resize-image-node',
    tool_name: 'resize_image_node',
    status: 'success',
    duration_ms: 200,
    message_id: TURN_ID,
    thread_id: THREAD_ID
  }
}

const MESSAGE_DELTA_TEXT =
  'The graph is **fully ready** to go — prompt set to the red fox in the snow.'

export const MESSAGE_DELTA_EVENT = agentMessageDeltaEvent(MESSAGE_DELTA_TEXT)

export function agentMessageDeltaEvent(delta: string): AgentWsEvent {
  return {
    type: 'agent_message_delta',
    data: { delta, message_id: TURN_ID, thread_id: THREAD_ID }
  }
}

export const MESSAGE_DONE_EVENT: AgentWsEvent = {
  type: 'agent_message_done',
  data: {
    message_id: TURN_ID,
    thread_id: THREAD_ID,
    usage: {
      input_tokens: 4493,
      output_tokens: 425,
      total_tokens: 12393,
      cache_read_input_tokens: 35596,
      cache_creation_input_tokens: 0
    }
  }
}

function agentFeatures(agentFlag: boolean): RemoteConfig {
  return {
    'agent-in-app-experience': agentFlag,
    posthog_project_token: 'phc_e2e_agent_panel',
    posthog_config: { advanced_disable_flags: true }
  }
}

async function mockAgentBoot(
  page: Page,
  {
    agentConsentAccepted,
    agentConsentLoadStatus,
    agentConsentLoadRefusalCode,
    agentConsentReads,
    agentConsentSave,
    agentConsentWebSession,
    agentConsentWrites,
    agentFlagEnabled,
    agentPanelInitiallyOpen,
    agentOnboardingCompleted,
    agentRetryAfter,
    agentBilling,
    acceptedTurns,
    agentRemoteConfig,
    crdtDebugEnabled,
    initialFeatureFlags,
    initialSettings,
    objectInfo,
    postedMessages,
    vueNodes
  }: Omit<AgentFixtures, 'agentPanel'> & {
    initialFeatureFlags: Record<string, unknown>
    initialSettings: Record<string, unknown>
    vueNodes: boolean
  }
): Promise<void> {
  let consentAccepted = agentConsentAccepted
  const csrfToken = 'csrf-e2e'

  await page.addInitScript(
    ({ initiallyOpen, onboardingCompleted, debugEnabled }) => {
      if (localStorage.getItem('Comfy.AgentPanel.open') === null) {
        localStorage.setItem('Comfy.AgentPanel.open', String(initiallyOpen))
      }
      if (localStorage.getItem('Comfy.AgentPanel.onboarded') === null) {
        localStorage.setItem(
          'Comfy.AgentPanel.onboarded',
          String(onboardingCompleted)
        )
      }
      if (debugEnabled) {
        localStorage.setItem('Comfy.Agent.CrdtDevPanel.open', 'true')
      }
    },
    {
      initiallyOpen: agentPanelInitiallyOpen,
      onboardingCompleted: agentOnboardingCompleted,
      debugEnabled: crdtDebugEnabled
    }
  )

  await mockBilling(page)
  await mockAgentIdentity(page)
  await page.route('**/api/billing/status', (route) =>
    agentBilling.fulfillStatus(route)
  )
  await page.route(
    'https://media.comfy.org/website/comfy-agent/**',
    (route) => {
      const url = route.request().url()
      if (url.endsWith('.mp4')) {
        return route.fulfill({ path: assetPath('plain_video.mp4') })
      }
      if (url.endsWith('.webm')) {
        return route.fulfill({
          path: assetPath('video/video-preview-wide.webm')
        })
      }
      return route.fulfill({ path: assetPath('image64x64.webp') })
    }
  )
  await page.route('**/api/assets**', (r) =>
    r.fulfill(jsonRoute({ assets: [] }))
  )

  const storedSettings: Record<string, unknown> = {
    'Comfy.TutorialCompleted': true,
    'Comfy.RightSidePanel.ShowErrorsTab': false,
    ...(vueNodes && { 'Comfy.VueNodes.Enabled': true }),
    ...initialSettings
  }
  await mockCloudBootRoutes(page, {
    features: {
      ...agentFeatures(agentFlagEnabled),
      'Comfy.Agent.CrdtDebug': crdtDebugEnabled,
      ...initialFeatureFlags,
      ...agentRemoteConfig
    },
    settings: storedSettings,
    objectInfo
  })
  await page.route('**/api/settings', (route) => {
    const request = route.request()
    if (request.method() === 'POST')
      Object.assign(storedSettings, request.postDataJSON())
    return route.fulfill(jsonRoute(storedSettings))
  })
  await page.route('**/api/settings/*', (route) => {
    const request = route.request()
    const id = decodeURIComponent(
      new URL(request.url()).pathname.split('/settings/')[1] ?? ''
    )
    if (request.method() === 'POST') {
      const value: unknown = request.postDataJSON()
      if (value === null) delete storedSettings[id]
      else storedSettings[id] = value
    } else if (!(id in storedSettings))
      return route.fulfill({
        ...jsonRoute({ code: 'NOT_FOUND', message: 'Setting is not set' }),
        status: 404
      })
    return route.fulfill(jsonRoute(storedSettings[id]))
  })
  let savedWorkflow: UserDataFullInfo | undefined
  let savedContent: string | undefined
  await page.route('**/api/userdata**', (route) => {
    const url = new URL(route.request().url())
    const path = decodeURIComponent(url.pathname.split('/userdata/')[1] ?? '')
    if (route.request().method() === 'POST' && path.startsWith('workflows/')) {
      savedContent = route.request().postData() ?? '{}'
      savedWorkflow = {
        path,
        modified: 1_788_825_600_000,
        size: route.request().postDataBuffer()?.length ?? 0
      }
      return route.fulfill(jsonRoute(savedWorkflow))
    }
    if (savedWorkflow && path === savedWorkflow.path)
      return route.fulfill({
        contentType: 'application/json',
        body: savedContent
      })
    return route.fulfill(
      jsonRoute(
        savedWorkflow && url.searchParams.get('dir') === 'workflows'
          ? [
              {
                ...savedWorkflow,
                path: savedWorkflow.path.slice('workflows/'.length)
              }
            ]
          : []
      )
    )
  })
  await page.route('**/api/workflows?*', (route) => {
    const workflows: WorkflowListResponse = {
      data: savedWorkflow
        ? [
            {
              id: WORKFLOW_ID,
              name: savedWorkflow.path.slice(
                'workflows/'.length,
                -'.json'.length
              ),
              created_at: '2026-09-01T00:00:00Z',
              updated_at: '2026-09-01T00:00:00Z',
              created_by: 'test-user-e2e',
              latest_version: 1
            }
          ]
        : [],
      pagination: {
        offset: 0,
        limit: 100,
        total: savedWorkflow ? 1 : 0,
        has_more: false
      }
    }
    return route.fulfill(jsonRoute(workflows))
  })
  await mockAgentSavedWorkflowSidebarFile(page, WORKFLOW_ID, {
    savedName: () =>
      savedWorkflow?.path.slice('workflows/'.length, -'.json'.length),
    savedContent: () => savedContent
  })
  const threads = emptyAgentThreadList()
  await page.route('**/api/agent/threads?*', (route) =>
    route.fulfill(jsonRoute(threads))
  )
  const storedConsent: GlobalSetting = {
    key: AGENT_CONSENT_SETTING_ID,
    value: true,
    updated_at: '2026-09-09T00:00:00Z'
  }
  if (agentConsentWebSession) {
    await page.route('**/api/auth/session', (route) =>
      route.fulfill(
        jsonRoute({
          user: {
            id: 'test-user-e2e',
            email: 'e2e@test.comfy.org',
            email_verified: true
          },
          csrf_token: csrfToken,
          expires_at: '2100-01-01T00:00:00.000Z',
          absolute_expires_at: '2100-01-08T00:00:00.000Z',
          has_personal_workspace: true
        })
      )
    )
    await page.route('**/api/workspaces/current', (route) =>
      route.fulfill(
        jsonRoute({
          id: 'ws-personal',
          name: 'Personal',
          type: 'personal',
          role: 'owner',
          auth_method: 'web_session',
          permissions: ['owner:*']
        })
      )
    )
  }
  await page.route(
    `**/api/global-settings/${AGENT_CONSENT_SETTING_ID}`,
    (route) => {
      if (
        agentConsentWebSession &&
        'authorization' in route.request().headers()
      ) {
        return route.fulfill({ status: 401 })
      }
      agentConsentReads.push(consentAccepted)
      if (agentConsentLoadStatus >= 400)
        return route.fulfill({
          ...(agentConsentLoadRefusalCode
            ? jsonRoute({
                code: agentConsentLoadRefusalCode,
                message: 'Refused'
              })
            : {}),
          status: agentConsentLoadStatus
        })
      return route.fulfill(
        consentAccepted
          ? jsonRoute(storedConsent)
          : {
              ...jsonRoute({
                code: 'NOT_FOUND',
                message: 'Setting is not set for this user and workspace'
              }),
              status: 404
            }
      )
    }
  )
  await page.route('**/api/global-settings', async (route) => {
    const request = route.request()
    if (request.method() !== 'POST') return route.fulfill({ status: 405 })
    if (
      agentConsentWebSession &&
      request.headers()['x-csrf-token'] !== csrfToken
    ) {
      return route.fulfill({ status: 401 })
    }
    const setting = zGlobalSettingValue.parse(request.postDataJSON())
    const { status, pending } = agentConsentSave
    agentConsentWrites.push(setting.value)
    await pending
    if (status >= 400) return route.fulfill({ status })
    consentAccepted = setting.value
    return route.fulfill({
      ...jsonRoute(storedConsent),
      status
    })
  })
  await page.route('**/api/auth/token', (r) =>
    r.fulfill(
      jsonRoute({
        token: 'mock-workspace-token',
        expires_at: '2100-01-01T00:00:00.000Z',
        user_id: 'uid-1',
        workspace: { id: 'ws-personal', name: 'Personal', type: 'personal' },
        role: 'owner',
        permissions: ['owner:*']
      })
    )
  )
  await page.route('**/api/workspaces', (r) =>
    r.fulfill(
      jsonRoute({
        workspaces: [
          {
            id: 'ws-personal',
            name: 'Personal',
            type: 'personal',
            role: 'owner'
          }
        ]
      })
    )
  )

  await page.route('**/api/agent/threads/*/messages', (route: Route) => {
    const request = route.request()
    if (request.method() === 'POST') {
      postedMessages.push(request.postData() ?? '')
      if (agentRetryAfter !== undefined)
        return route.fulfill({
          status: 503,
          headers: {
            'content-type': 'application/json',
            'retry-after': agentRetryAfter
          },
          body: JSON.stringify(FUNDS_UNAVAILABLE)
        })
      const accepted: AgentTurnAccepted = {
        ...TURN_ACCEPTED,
        message_id:
          postedMessages.length === 1
            ? TURN_ID
            : `${TURN_ID}-${postedMessages.length}`
      }
      acceptedTurns.push(accepted)
      return route.fulfill({
        status: 202,
        contentType: 'application/json',
        body: JSON.stringify(accepted)
      })
    }
    return route.fulfill(jsonRoute([]))
  })

  await page.route('**/api/agent/threads/*/messages/*/cancel', (route: Route) =>
    route.fulfill(jsonRoute(CANCEL_ACCEPTED))
  )
}

type AgentFixtures = {
  acceptedTurns: AgentTurnAccepted[]
  agentBilling: AgentBillingFixture
  agentConsentAccepted: boolean
  agentConsentLoadStatus: number
  agentConsentLoadRefusalCode: string | undefined
  agentConsentReads: boolean[]
  agentConsentSave: { status: number; pending?: Promise<void> }
  agentConsentWebSession: boolean
  agentConsentWrites: boolean[]
  agentFlagEnabled: boolean
  agentPanel: AgentPanel
  agentPanelInitiallyOpen: boolean
  agentOnboardingCompleted: boolean
  agentRetryAfter: string | undefined
  agentRemoteConfig: Partial<RemoteConfig>
  crdtDebugEnabled: boolean
  /** `'server'` loads real node definitions instead of the empty catalog. */
  objectInfo: 'server' | undefined
  postedMessages: string[]
}

export const agentTest = comfyPageFixture.extend<AgentFixtures>({
  acceptedTurns: async ({ agentFlagEnabled: _agentFlagEnabled }, use) => {
    await use([])
  },
  agentBilling: async ({ agentFlagEnabled: _agentFlagEnabled }, use) => {
    await use(new AgentBillingFixture())
  },
  agentConsentAccepted: [true, { option: true }],
  agentConsentLoadStatus: [200, { option: true }],
  agentConsentLoadRefusalCode: [undefined, { option: true }],
  agentConsentReads: async ({ agentFlagEnabled: _agentFlagEnabled }, use) => {
    await use([])
  },
  agentConsentSave: async ({ agentFlagEnabled: _agentFlagEnabled }, use) => {
    await use({ status: 200 })
  },
  agentConsentWebSession: [false, { option: true }],
  agentConsentWrites: async ({ agentFlagEnabled: _agentFlagEnabled }, use) => {
    await use([])
  },
  agentFlagEnabled: [true, { option: true }],
  agentPanel: async ({ comfyPage }, use) => {
    await use(new AgentPanel(comfyPage.page))
  },
  agentPanelInitiallyOpen: [false, { option: true }],
  agentOnboardingCompleted: [true, { option: true }],
  agentRetryAfter: [undefined, { option: true }],
  agentRemoteConfig: [{}, { option: true }],
  crdtDebugEnabled: [false, { option: true }],
  objectInfo: [undefined, { option: true }],
  page: async (
    {
      agentConsentAccepted,
      agentConsentLoadStatus,
      agentConsentLoadRefusalCode,
      agentConsentReads,
      agentConsentSave,
      agentConsentWebSession,
      agentConsentWrites,
      agentFlagEnabled,
      agentPanelInitiallyOpen,
      agentOnboardingCompleted,
      agentRetryAfter,
      agentBilling,
      acceptedTurns,
      agentRemoteConfig,
      crdtDebugEnabled,
      initialFeatureFlags,
      initialSettings,
      objectInfo,
      page,
      postedMessages
    },
    use,
    testInfo
  ) => {
    await mockAgentBoot(page, {
      agentConsentAccepted,
      agentConsentLoadStatus,
      agentConsentLoadRefusalCode,
      agentConsentReads,
      agentConsentSave,
      agentConsentWebSession,
      agentConsentWrites,
      agentFlagEnabled,
      agentPanelInitiallyOpen,
      agentOnboardingCompleted,
      agentRetryAfter,
      agentBilling,
      acceptedTurns,
      agentRemoteConfig,
      crdtDebugEnabled,
      initialFeatureFlags,
      initialSettings,
      objectInfo,
      postedMessages,
      vueNodes: testInfo.tags.includes('@vue-nodes')
    })
    await use(page)
  },
  postedMessages: async ({ agentFlagEnabled: _agentFlagEnabled }, use) => {
    await use([])
  }
})

/**
 * A single node on an otherwise empty canvas, placed left of the floating
 * Agent panel so its title stays clickable.
 */
export async function addNodeBesideAgentPanel(
  comfyPage: ComfyPage,
  type: string
): Promise<NodeReference> {
  await comfyPage.nodeOps.clearGraph()
  const node = await comfyPage.nodeOps.addNode(type, undefined, {
    x: 100,
    y: 150
  })
  await comfyPage.nextFrame()
  return node
}

/** The parsed turn body the composer posted, in send order. */
export function sentTurn(postedMessages: string[], index = 0) {
  return zAgentPostMessageRequest.parse(JSON.parse(postedMessages[index]))
}
