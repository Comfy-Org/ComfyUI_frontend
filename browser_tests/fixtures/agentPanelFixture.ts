import { expect } from '@playwright/test'
import type { Locator, Page, Route, WebSocketRoute } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }
import type { AgentFollowerHostSocket } from '@e2e/fixtures/agentFollowerHostSocket'

import type {
  AgentRunMode,
  BillingBalanceResponse,
  BillingStatusResponse,
  GlobalSetting,
  ListAssetsResponse,
  WorkflowListResponse
} from '@comfyorg/ingest-types'

import type { RemoteConfig } from '@/platform/remoteConfig/types'
import type { UserDataFullInfo } from '@comfyorg/api-client/types'
import {
  AGENT_CONSENT_SETTING_ID,
  AGENT_ONBOARDED_SCOPES_SETTING_ID
} from '@/platform/settings/constants/agent'
import { accountScope } from '@/platform/workflow/persistence/base/accountScope'
import { StorageKeys } from '@/platform/workflow/persistence/base/storageKeys'
import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'
import type { ComfyNodeDef } from '@comfyorg/object-info-parser'
import type { AgentTurnAccepted } from '@/workbench/extensions/agent/schemas/agentApiSchema'

import { mockAgentIdentity } from '@e2e/fixtures/agentSocket'
import { cloudAppFixture, waitForCloudApp } from '@e2e/fixtures/cloudAppFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { subscribeAgentWorkflow } from '@e2e/fixtures/utils/subscribeAgentWorkflow'
import {
  AGENT_COMPOSER_THREAD_ID,
  agentComposerRunMode,
  createAgentComposerConversation,
  createAgentComposerThreadList
} from '@e2e/fixtures/data/agent/agentComposerPerformance'
import { emptyAgentThreadList } from '@e2e/fixtures/data/agent/agentThreadList'
import { AGENT_COMPOSER_LABEL } from '@e2e/fixtures/utils/agentComposerLabel'
import { mockBilling } from '@e2e/fixtures/utils/cloudBillingMocks'
import { bootCloud, mockCloudBoot } from '@e2e/fixtures/utils/cloudBootMocks'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { nextFrame } from '@e2e/fixtures/utils/timing'
import type { WorkspaceStore } from '@e2e/types/globals'

const APP_URL = process.env.PLAYWRIGHT_TEST_URL || 'http://localhost:8188'
const AGENT_ACCOUNT_SCOPE = accountScope('test-user-e2e', 'ws-personal')!

const onboardedScopesByPage = new WeakMap<Page, string[]>()

export const AGENT_ONBOARDING_SCOPE_KEY =
  StorageKeys.agentOnboarded(AGENT_ACCOUNT_SCOPE)

export function storedOnboardedScopes(page: Page): readonly string[] {
  return onboardedScopesByPage.get(page) ?? []
}

function agentFeatures(agentFlag: boolean): RemoteConfig {
  return {
    'agent-in-app-experience': agentFlag,
    posthog_project_token: 'phc_e2e_agent_panel',
    posthog_config: { advanced_disable_flags: true }
  }
}

interface BootAgentAppOptions {
  /** Extra `/api/settings` entries layered over the panel defaults. */
  settings?: Record<string, unknown>
  /** Extra authenticated `/api/features` values layered over panel defaults. */
  features?: Partial<RemoteConfig>
  vueNodes?: boolean
  /** Server definitions, optionally augmented with deterministic test entries. */
  objectInfo?: 'server' | Record<string, ComfyNodeDef>
  /** Preserve existing tests by default; onboarding specs opt into the tour. */
  onboardingCompleted?: boolean
  /**
   * Assets the Media Assets panel serves. Defaults to empty, which is what
   * every panel spec that does not care about assets expects; specs covering
   * asset-to-composer flows seed it instead of re-routing `/api/assets` after
   * boot and relying on route-precedence order.
   */
  assets?: ListAssetsResponse
  /** Replaces `mockBilling`'s default billing status. */
  billingStatus?: BillingStatusResponse
  billingBalance?: BillingBalanceResponse
  beforeNavigate?: (page: Page) => Promise<void>
}

async function mockAgentBoot(
  page: Page,
  {
    agentFlag,
    settings,
    features,
    vueNodes,
    objectInfo,
    assets,
    billingBalance,
    billingStatus
  }: { agentFlag: boolean } & BootAgentAppOptions
): Promise<void> {
  const onboardedScopes: string[] = []
  onboardedScopesByPage.set(page, onboardedScopes)
  await mockCloudBoot(page, {
    features: { ...agentFeatures(agentFlag), ...features },
    settings: {
      'Comfy.TutorialCompleted': true,
      'Comfy.RightSidePanel.ShowErrorsTab': false,
      [AGENT_ONBOARDED_SCOPES_SETTING_ID]: onboardedScopes,
      ...settings,
      ...((vueNodes || cloudAppFixture.info().tags.includes('@vue-nodes')) && {
        'Comfy.VueNodes.Enabled': true
      })
    },
    objectInfo
  })
  await mockBilling(page, { billingBalance, billingStatus })
  await mockAgentIdentity(page)
  const storedConsent: GlobalSetting = {
    key: AGENT_CONSENT_SETTING_ID,
    value: true,
    updated_at: '2026-09-09T00:00:00Z'
  }
  await page.route(
    `**/api/global-settings/${AGENT_CONSENT_SETTING_ID}`,
    (route) => route.fulfill(jsonRoute(storedConsent))
  )
  await page.route(
    `**/api/settings/${AGENT_ONBOARDED_SCOPES_SETTING_ID}`,
    (route) => {
      const request = route.request()
      if (request.method() === 'POST') {
        const posted: unknown = request.postDataJSON()
        const scopes = Array.isArray(posted)
          ? posted.filter((scope): scope is string => typeof scope === 'string')
          : []
        onboardedScopes.splice(0, onboardedScopes.length, ...scopes)
      }
      return route.fulfill(jsonRoute(onboardedScopes))
    }
  )
  const listedAssets: ListAssetsResponse = assets ?? {
    assets: [],
    total: 0,
    has_more: false
  }
  // Scoped to the list endpoint so a spec can still route `/api/assets/<id>/content`
  // for the file itself; `**/api/assets**` would otherwise swallow it.
  await page.route('**/api/assets?**', (r) =>
    r.fulfill(jsonRoute(listedAssets))
  )
  await page.route('**/api/assets', (r) => r.fulfill(jsonRoute(listedAssets)))
  // The bootstrapped project token makes PostHogTelemetryProvider run a real
  // posthog.init(); route its ingest host so CI never emits live third-party
  // traffic under the fabricated token.
  await page.route('**://t.comfy.org/**', (r) =>
    r.fulfill(jsonRoute({ status: 1 }))
  )
}

type BootSubscribedAgentTabOptions = Pick<BootAgentAppOptions, 'objectInfo'> & {
  page: Page
  getAgentSocket: () => Promise<WebSocketRoute>
  turn: AgentTurnAccepted & { workflow_id: string }
  prompt: string
}

export async function bootSubscribedAgentTab({
  page,
  getAgentSocket,
  turn,
  prompt,
  objectInfo
}: BootSubscribedAgentTabOptions) {
  await bootAgentApp(page, true, {
    objectInfo,
    beforeNavigate: async (page) => {
      await mockAgentTurnApi(page, turn)
      await mockWorkflowPersistence(page, turn.workflow_id)
    }
  })
  await loadIntoBootWorkflow(page, BLANK_WORKFLOW)

  const agentPanel = new AgentPanel(page)
  await agentPanel.open()
  const socket = await getAgentSocket()
  await subscribeAgentWorkflow({
    agentPanel,
    socket,
    workflowId: turn.workflow_id,
    prompt
  })
  return socket
}

export async function mockAgentTurnApi(
  page: Page,
  turnAccepted: AgentTurnAccepted,
  beforeAccept?: () => Promise<void>
): Promise<void> {
  const threads = emptyAgentThreadList()
  const runMode: AgentRunMode = { mode: 'ask_approval', credit_limit: null }
  await page.route('**/api/experiment/models', (route) =>
    route.fulfill(jsonRoute([]))
  )
  await page.route('**/api/agent/threads?*', (route) =>
    route.fulfill(jsonRoute(threads))
  )
  await page.route('**/api/agent/run-mode', (route) =>
    route.fulfill(jsonRoute(runMode))
  )
  await page.route('**/api/agent/threads/*/messages', async (route) => {
    if (route.request().method() === 'GET') {
      await route.fulfill(jsonRoute([]))
      return
    }
    await beforeAccept?.()
    await route.fulfill(jsonRoute(turnAccepted))
  })
}

export async function mockWorkflowPersistence(
  page: Page,
  workflowId: string
): Promise<void> {
  let savedName: string | undefined
  await page.route('**/api/userdata/*', (route) => {
    const request = route.request()
    const path = decodeURIComponent(
      new URL(request.url()).pathname.split('/userdata/')[1]
    )
    if (request.method() !== 'POST' || !path.startsWith('workflows/'))
      return route.fallback()
    savedName = path.slice('workflows/'.length, -'.json'.length)
    const saved: UserDataFullInfo = {
      path,
      modified: Date.now(),
      size: request.postDataBuffer()?.length ?? 0
    }
    return route.fulfill(jsonRoute(saved))
  })
  const fulfillWorkflowList = (route: Route) => {
    const workflows: WorkflowListResponse = {
      data:
        savedName === undefined
          ? []
          : [
              {
                id: workflowId,
                name: savedName,
                created_at: '2026-09-01T00:00:00Z',
                updated_at: '2026-09-01T00:00:00Z',
                created_by: 'test-user-e2e',
                latest_version: 1
              }
            ],
      pagination: {
        has_more: false,
        limit: 100,
        offset: 0,
        total: savedName === undefined ? 0 : 1
      }
    }
    return route.fulfill(jsonRoute(workflows))
  }
  await page.route('**/api/workflows?*', fulfillWorkflowList)
  await page.route('**/api/workflows', fulfillWorkflowList)
}

export async function sendUnsavedWorkflowPromptAndWaitForSubscribe(
  panel: Locator,
  hostSocket: AgentFollowerHostSocket,
  prompt: string,
  { expectedConnections }: { expectedConnections?: number } = {}
): Promise<void> {
  if (expectedConnections !== undefined)
    await expect
      .poll(() => hostSocket.connectionCount())
      .toBe(expectedConnections)
  else await expect.poll(() => hostSocket.connectionCount()).toBeGreaterThan(0)

  const composer = panel.getByRole('textbox', { name: AGENT_COMPOSER_LABEL })
  await composer.fill(prompt)
  await panel.getByRole('button', { name: enMessages.agent.send }).click()
  await expect(panel.getByText(prompt).first()).toBeVisible()
  await hostSocket.waitForSubscribe()
}

type AgentFixtures = {
  agentFlagEnabled: boolean
  crdtDebugEnabled: boolean
}

/**
 * Drives a raw `page` against fully-mocked endpoints, like the cloud
 * siblings (`comfyPage` would reach the OSS devtools backend during setup
 * and its request-context settings seed bypasses page routes): boot mocks,
 * signed-in `bootCloud`, navigate, wait for the app.
 */
export const agentTest = cloudAppFixture.extend<AgentFixtures>({
  agentFlagEnabled: [true, { option: true }],
  crdtDebugEnabled: [false, { option: true }],
  page: async ({ crdtDebugEnabled, page }, use) => {
    if (crdtDebugEnabled) {
      await page.addInitScript(() => {
        localStorage.setItem('Comfy.Agent.CrdtDebug.enabled', 'true')
        localStorage.setItem('Comfy.Agent.CrdtDevPanel.open', 'true')
      })
    }
    await use(page)
  }
})

type RestoredTargetlessAgentThreadFixtures = {
  agentComposerTurnCount: number
  agentComposerPanel: AgentPanel
}

export const restoredTargetlessAgentThreadTest =
  agentTest.extend<RestoredTargetlessAgentThreadFixtures>({
    agentComposerTurnCount: [0, { option: true }],
    agentComposerPanel: async (
      { page, agentFlagEnabled, agentComposerTurnCount },
      use
    ) => {
      const messages = createAgentComposerConversation(agentComposerTurnCount)
      const threads = createAgentComposerThreadList(messages)

      await page.route('**/api/experiment/models', (route) =>
        route.fulfill(jsonRoute([]))
      )
      await page.route('**/api/agent/threads?*', (route) =>
        route.fulfill(jsonRoute(threads))
      )
      await page.route('**/api/agent/run-mode', (route) =>
        route.fulfill(jsonRoute(agentComposerRunMode))
      )
      await page.route('**/api/agent/threads/*/messages', (route) => {
        if (route.request().method() !== 'GET') return route.fallback()
        return route.fulfill(jsonRoute(messages))
      })
      await page.addInitScript(
        ({ key, threadId }) => localStorage.setItem(key, threadId),
        {
          key: StorageKeys.agentThread(AGENT_ACCOUNT_SCOPE),
          threadId: AGENT_COMPOSER_THREAD_ID
        }
      )
      await bootAgentApp(page, agentFlagEnabled)

      const agentPanel = new AgentPanel(page)
      await agentPanel.open()
      await use(agentPanel)
    }
  })

export async function bootAgentApp(
  page: Page,
  agentFlag: boolean,
  options: BootAgentAppOptions = {}
): Promise<void> {
  const { onboardingCompleted = true } = options
  await page.addInitScript(
    ({ key, completed }) => {
      if (localStorage.getItem(key) === null) {
        localStorage.setItem(key, String(completed))
      }
    },
    {
      key: StorageKeys.agentOnboarded(AGENT_ACCOUNT_SCOPE),
      completed: onboardingCompleted
    }
  )
  await mockAgentBoot(page, { agentFlag, ...options })
  await options.beforeNavigate?.(page)
  await bootCloud(page)
  await page.goto(APP_URL)
  await waitForCloudApp(page)
}

/**
 * Replaces the boot tab's graph in place. Boot's own default-workflow load is
 * not awaited by {@link bootAgentApp}, so the active workflow is awaited
 * first. The follower merges a subscribe's catch-up into whatever the canvas
 * already shows; a fake host doc must therefore start from the same graph
 * the canvas holds.
 *
 * Reloading the active tab restores that tab's saved viewport, which is the
 * boot graph's, not one framing `json`; the CI boot graph parks it at the
 * origin, so the view is fitted afterwards to keep node headers clickable.
 */
export async function loadIntoBootWorkflow(
  page: Page,
  json: ComfyWorkflowJSON
): Promise<void> {
  await page.waitForFunction(() => {
    const workspace = window.app?.extensionManager as WorkspaceStore | undefined
    return (
      workspace?.workflow.tabsRestored === true &&
      workspace.workflow.activeWorkflow != null
    )
  })
  await page.evaluate(async (json) => {
    const app = window.app!
    const activeWorkflow = (app.extensionManager as WorkspaceStore).workflow
      .activeWorkflow!
    await app.loadGraphData(json, true, true, activeWorkflow)
    if (json.nodes.length > 0) {
      await app.extensionManager.command.execute('Comfy.Canvas.FitView')
      await new Promise<void>((resolve) => {
        const ds = app.canvas.ds
        let lastScale = ds.scale
        let lastX = ds.offset[0]
        let lastY = ds.offset[1]
        let settledFrames = 0
        const waitForSettle = () => {
          const unchanged =
            ds.scale === lastScale &&
            ds.offset[0] === lastX &&
            ds.offset[1] === lastY
          settledFrames = unchanged ? settledFrames + 1 : 0
          lastScale = ds.scale
          lastX = ds.offset[0]
          lastY = ds.offset[1]
          if (settledFrames >= 2) resolve()
          else requestAnimationFrame(waitForSettle)
        }
        requestAnimationFrame(waitForSettle)
      })
    }
  }, json)
  await nextFrame(page)
}

export const BLANK_WORKFLOW: ComfyWorkflowJSON = {
  last_node_id: 0,
  last_link_id: 0,
  nodes: [],
  links: [],
  version: 0.4
}
