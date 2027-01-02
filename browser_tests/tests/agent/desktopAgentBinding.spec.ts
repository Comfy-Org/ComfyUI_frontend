import type { UserDataFullInfo } from '@comfyorg/api-client/types'
import type {
  AgentMessage,
  AgentThreadListResponse,
  WorkflowListResponse,
} from '@comfyorg/ingest-types'
import { HostDoc } from '@e2e/fixtures/agentConversationHostDoc'
import { Topbar } from '@e2e/fixtures/components/Topbar'
import {
  AGENT_NODE_IDS,
  addLoadImageNode,
  catalog,
  emptySeed,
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
  'host page reload',
  'host zero page reload',
]) {
  const matches = scenario !== 'different'
  const reload = scenario.endsWith('reload')
  const expectedId = reload ? 'ad335be9-6418-49cd-8990-4ebfc6dbe47a' : original
  const afterClose = {
    different: { graphId: original },
    matching: { graphId: original, closed: true },
  }[scenario]
  const check = scenario.endsWith('page reload')
    ? 'checkPageReloads'
    : 'checkClose'

  test(
    'restores an unloaded background tab with a ' + scenario + ' document',
    {
      tag: [
        '@desktop',
        '@ui',
        ...(scenario.startsWith('host') ? ['@vue-nodes'] : []),
      ],
    },
    async ({ page, agentPanel, getAgentSocket, comfyPage }) => {
      // These cases boot Desktop up to five times, including draft recovery.
      test.setTimeout(
        { checkPageReloads: 120_000, checkClose: test.info().timeout }[check],
      )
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
      // FRONT-5476 https://github.com/Comfy-Org/ComfyUI_frontend/pull/26179
      const writes: string[] = []
      let reads = 0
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
        if (route.request().method() !== 'GET') {
          writes.push(route.request().method())
          file = route.request().postData() ?? ''
          return route.fulfill(jsonRoute(savedFile))
        }
        reads++
        return route.fulfill({ contentType: 'application/json', body: file })
      })
      const bytes = (revision: number) =>
        JSON.stringify({
          revision,
          id: scenario.endsWith('zero page reload')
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
        })
      let file = bytes(revision)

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
        route.fulfill(
          jsonRoute(
            route.request().method() === 'GET'
              ? history
              : {
                  thread_id: THREAD_ID,
                  workflow_id: TARGET_ID,
                  message_id: '9f8e7d6c-5b4a-4392-8170-6f5e4d3c2b1a',
                },
          ),
        ),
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
      await expect.poll(savedId).toBe(expectedId)
      const savedBinding = () =>
        page.evaluate(
          ([key, id]) => {
            const record = JSON.parse(localStorage.getItem(key) ?? '{}')[id]
            return record && { graphId: record.graphId, closed: record.closed }
          },
          [BINDING_KEY, TARGET_ID] as const,
        )
      async function checkReload(enabled: boolean) {
        await page.reload()
        await expect(topbar.getActiveTab()).toContainText('Portrait', {
          timeout: 45000,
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
        if (!scenario.startsWith('host')) {
          await checkReload(true)
          await comfyPage.searchBoxV2.addNode('Note')
          const note = page.getByRole('textbox', { name: 'text', exact: true })
          await expect(note).toBeVisible()
          await checkReload(true)
          await expect(note).toBeVisible()
          const originalBytes = file
          file = bytes(++revision)
          await checkReload(false)
          await expect(note).toHaveCount(0)
          expect(file).toBe(bytes(1))
          file = originalBytes
          await checkReload(true)
          await expect(note).toBeVisible()
          file = bytes(++revision)
          await checkReload(false)
          await expect(note).toHaveCount(0)
          await comfyPage.searchBoxV2.addNode('Note')
          await expect(note).toBeVisible()
          await page.evaluate(() => {
            window.dispatchEvent(new PageTransitionEvent('pagehide'))
          })
          await page.keyboard.press('Escape')
          await page.keyboard.press('ControlOrMeta+z')
          await expect(note).toHaveCount(0)
          await checkReload(false)
          await expect(note).toHaveCount(0)
          expect(writes).toEqual([])
          return
        }
        const host = new HostDoc(TARGET_ID, emptySeed, catalog)
        const [id] = AGENT_NODE_IDS
        const node = page.locator(`[data-node-id="${id}"]`)
        await expect(node).toHaveCount(0)
        await agentPanel.sendButton.click()
        await expect(agentPanel.userMessageBubbles).toHaveCount(2)
        const socket = await getAgentSocket()
        host.apply([addLoadImageNode(id, 0)])
        socket.send(JSON.stringify(host.subscribed()))
        // Empty state vector. No host frames are sent on subsequent loads.
        socket.send(JSON.stringify(host.catchUp('AA==')))
        await expect(node).toBeVisible({ timeout: 15000 })
        for (let i = 0; i < 2; i++) {
          await checkReload(true)
          await expect(node).toBeVisible()
        }
        const originalBytes = file
        file = bytes(++revision)
        expect(file).not.toBe(originalBytes)
        const before = reads
        await checkReload(false)
        expect.soft(reads).toBeGreaterThan(before)
        expect.soft(writes).toEqual([])
        const persisted = await page.evaluate(
          async (path) =>
            (await fetch('/api/userdata/' + encodeURIComponent(path))).text(),
          PORTRAIT_PATH,
        )
        expect.soft(persisted).toBe(bytes(1))
        await expect.soft(node, 'old host edit on replacement').toHaveCount(0)
        file = originalBytes
        await checkReload(true)
        await expect(node).toBeVisible()
        await expect(topbar.getActiveTab()).toContainText('Portrait')
        // The restored Load Image node can cover the default search point.
        // https://github.com/Comfy-Org/ComfyUI_frontend/actions/runs/52772256156/job/163341984688
        const canvas = page.locator('#graph-canvas')
        const findFreePoint = () =>
          canvas.evaluate((element) =>
            [200, 600]
              .map((x) => ({ x, y: 200 }))
              .find(({ x, y }) => document.elementFromPoint(x, y) === element),
          )
        await expect.poll(findFreePoint).toBeDefined()
        const position = await findFreePoint()
        if (!position) throw new Error('Canvas became obscured')
        await comfyPage.searchBoxV2.addNode('Note', { position })
        const note = page.getByRole('textbox', { name: 'text', exact: true })
        await note.fill('Portrait recovery 5476')
        await note.blur()
        await page.keyboard.press('ControlOrMeta+s')
        await expect.poll(() => file).toContain('Portrait recovery 5476')
        expect(writes).toEqual(['POST'])
        expect(JSON.parse(file).nodes).toContainEqual(
          expect.objectContaining({ id: String(id), type: 'LoadImage' }),
        )
      }
      async function checkClose() {
        await topbar.closeWorkflowTab('Portrait')
        await expect(topbar.getWorkflowTab('Portrait')).toHaveCount(0)
        await expect.poll(savedBinding).toEqual(afterClose)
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
