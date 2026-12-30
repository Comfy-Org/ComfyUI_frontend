import type { UserDataFullInfo } from '@comfyorg/api-client/types'
import type {
  AgentMessage,
  AgentThreadListResponse,
  WorkflowListResponse,
} from '@comfyorg/ingest-types'
import { Topbar } from '@e2e/fixtures/components/Topbar'
import {
  AGENT_NODE_IDS,
  addLoadImageNode,
} from '@e2e/fixtures/data/agent/agentRemoteApply'
import { desktopAgentConsentTest as test } from '@e2e/fixtures/desktopAgentConsentFixture'
import { AgentRemoteApplyHarness } from '@e2e/fixtures/helpers/AgentRemoteApplyHarness'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import type { WorkspaceStore } from '@e2e/types/globals'
import type { Page } from '@playwright/test'
import { expect } from '@playwright/test'

import { StorageKeys } from '@/platform/workflow/persistence/base/storageKeys'

const BINDING_KEY = StorageKeys.agentWorkflowTabBindings('personal')
const THREAD_KEY = StorageKeys.agentThread('personal')
const PORTRAIT_PATH = 'workflows/Portrait.json'
const TARGET_ID = 'a81718a4-02ae-41e6-ae85-000000000001'
const THREAD_ID = '6f4b1e2a-7c3d-4e5f-8a9b-0c1d2e3f4a5b'
const TURN_ID = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d'

const original = 'ad335be9-6418-49cd-8990-4ebfc6dbe47e'
test.use({
  desktopSignedIn: true,
  desktopAutoOpenAgent: false,
  initialLocalStorage: {
    [BINDING_KEY]: JSON.stringify({
      [TARGET_ID]: {
        tabPath: PORTRAIT_PATH,
        graphId: original,
        confirmedAt: Date.now(),
      },
    }),
    [THREAD_KEY]: THREAD_ID,
  },
})
for (const scenario of [
  'different',
  'matching',
  'legacy reload',
  'page reload',
  'zero page reload',
]) {
  const matches = scenario !== 'different'
  const reload = scenario.endsWith('reload')
  const expectedId = reload ? 'ad335be9-6418-49cd-8990-4ebfc6dbe47a' : original
  const afterClose = matches ? undefined : original
  const check = scenario.endsWith('page reload')
    ? 'checkPageReloads'
    : 'checkClose'

  test(
    'restores an unloaded background tab with a ' + scenario + ' document',
    { tag: ['@desktop', '@ui'] },
    async ({ page, agentPanel, comfyPage }) => {
      await page.route('**/api/workflows?*', (route) =>
        route.fulfill(
          jsonRoute({
            data: [
              {
                id: TARGET_ID,
                name: 'Portrait',
                created_at: '2026-09-01T00:00:00Z',
                updated_at: '2026-09-01T00:00:00Z',
                created_by: 'test-user-e2e',
                latest_version: 1,
              },
            ],
            pagination: { offset: 0, limit: 100, total: 1, has_more: false },
          } satisfies WorkflowListResponse),
        ),
      )
      let revision = 0
      const savedFile: UserDataFullInfo = {
        path: PORTRAIT_PATH,
        modified: Date.now(),
        size: 1,
      }
      await page.route('**/api/userdata?*', (route) => {
        const dir = new URL(route.request().url()).searchParams.get('dir')
        if (dir !== 'workflows') return route.fallback()
        return route.fulfill(
          jsonRoute([
            { ...savedFile, path: savedFile.path.slice('workflows/'.length) },
          ]),
        )
      })
      await page.route('**/api/userdata/*', (route) => {
        const path = decodeURIComponent(
          new URL(route.request().url()).pathname.split('/userdata/')[1],
        )
        if (path !== PORTRAIT_PATH) return route.fallback()
        return route.fulfill(
          jsonRoute({
            revision,
            id:
              scenario === 'zero page reload'
                ? '00000000-0000-0000-0000-000000000000'
                : reload
                  ? 'legacy-x'
                  : matches
                    ? original
                    : 'ad335be9-6418-49cd-8990-4ebfc6dbe47f',
            last_node_id: 0,
            last_link_id: 0,
            nodes: [],
            links: [],
            groups: [],
            config: {},
            extra: {},
            version: 0.4,
          }),
        )
      })

      const history: AgentMessage[] = [
        {
          id: 'user-1',
          thread_id: THREAD_ID,
          turn_id: TURN_ID,
          seq: 1,
          role: 'user',
          status: 'complete',
          workflow_id: TARGET_ID,
          content: { text: 'Earlier request' },
        },
      ]
      const threads: AgentThreadListResponse = {
        threads: [
          {
            id: THREAD_ID,
            title: 'Duplicate target',
            preview: 'Earlier request',
            workflow_id: TARGET_ID,
            status: 'active',
            message_count: 1,
            created_at: '2026-09-19T00:00:00Z',
            updated_at: '2026-09-19T00:00:00Z',
            last_message_at: '2026-09-19T00:00:00Z',
          },
        ],
        pagination: { offset: 0, limit: 100, total: 1, has_more: false },
      }
      await page.route(
        '**/api/agent/threads?*',
        async (route) => {
          await reloadBackgroundTab(page, reload, expectedId)
          await route.fulfill(jsonRoute(threads))
        },
        { times: 1 },
      )
      await page.route('**/api/agent/threads/*/messages', (route) =>
        route.fulfill(jsonRoute(history)),
      )

      const topbar = new Topbar(page)
      await expect(topbar.getActiveTab()).toContainText('Unsaved Workflow')

      await page.evaluate(
        async ({ path, reload, original }) => {
          const store = (window.app!.extensionManager as WorkspaceStore)
            .workflow
          await store.syncWorkflows()
          if (reload) {
            const tab = await store.getWorkflowByPath(path)!.load()
            tab.changeTracker.reset({
              ...tab.changeTracker.activeState,
              id: original,
            })
          }
          store.openWorkflowsInBackground({ right: [path] })
        },
        { path: PORTRAIT_PATH, reload, original },
      )
      await expect(topbar.getWorkflowTab('Portrait')).toBeVisible()
      await agentPanel.open()
      await expect(agentPanel.userMessageBubbles).toHaveText([
        'Earlier request',
      ])
      await expect(topbar.getActiveTab()).toContainText('Portrait')
      await agentPanel.composer.fill('Check workflow target')
      await expect(agentPanel.sendButton).toBeEnabled({ enabled: matches })

      const savedId = () =>
        page.evaluate(
          ([key, id]) =>
            JSON.parse(localStorage.getItem(key) ?? '{}')[id]?.graphId,
          [BINDING_KEY, TARGET_ID] as const,
        )
      expect(await savedId()).toBe(expectedId)
      // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26179#pullrequestreview-6555439701
      async function checkReload(enabled: boolean) {
        await page.reload()
        await expect(topbar.getActiveTab()).toContainText('Portrait', {
          timeout: 15000,
        })
        if (!(await agentPanel.composer.isVisible())) await agentPanel.open()
        await expect(agentPanel.userMessageBubbles).toHaveText([
          'Earlier request',
        ])
        await agentPanel.composer.fill('Check restored target')
        await expect(agentPanel.sendButton).toBeEnabled({ enabled })
      }
      async function checkPageReloads() {
        await page.route('**/api/agent/threads?*', (route) =>
          route.fulfill(jsonRoute(threads)),
        )
        await checkReload(true)
        await comfyPage.searchBoxV2.addNode('Note')
        const note = page.getByRole('textbox', { name: 'text', exact: true })
        await expect(note).toBeVisible()
        await checkReload(true)
        await expect(note).toBeVisible()
        revision++
        await checkReload(false)
      }
      async function checkClose() {
        await topbar.closeWorkflowTab('Portrait')
        await expect(topbar.getWorkflowTab('Portrait')).toHaveCount(0)
        await expect.poll(savedId).toBe(afterClose)
      }
      await { checkPageReloads, checkClose }[check]()
    },
  )
}

test.describe('live workflow', () => {
  test.use({ initialLocalStorage: {}, desktopAutoOpenAgent: true })

  test(
    'shows the edit on the re-identified blank tab',
    { tag: ['@desktop', '@ui', '@vue-nodes'] },
    async ({ page }) => {
      const agent = new AgentRemoteApplyHarness(page)
      const [nodeId] = AGENT_NODE_IDS
      await agent.setUp()
      await agent.openAndTarget()
      agent.applyOnHost([addLoadImageNode(nodeId, 0)])
      await agent.sendPrompt('add a load image node')
      await expect(agent.node(nodeId)).toBeVisible({ timeout: 15000 })
    },
  )
})

async function reloadBackgroundTab(page: Page, reload: boolean, id: string) {
  if (!reload) return
  await page.evaluate(
    async ({ path, id }) => {
      const store = (window.app!.extensionManager as WorkspaceStore).workflow
      const tab = store.getWorkflowByPath(path)!
      tab.unload()
      const fresh = await tab.load()
      fresh.changeTracker.reset({
        ...fresh.changeTracker.activeState,
        id,
      })
    },
    { path: PORTRAIT_PATH, id },
  )
}
