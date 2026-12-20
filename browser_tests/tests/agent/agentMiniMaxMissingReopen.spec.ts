import type { Page } from '@playwright/test'
import { expect } from '@playwright/test'

import { HostDoc } from '@e2e/fixtures/agentConversationHostDoc'
import { AgentFollowerHostSocket } from '@e2e/fixtures/agentFollowerHostSocket'
import {
  agentTest as test,
  bootAgentApp,
} from '@e2e/fixtures/agentPanelFixture'

import { Topbar } from '@e2e/fixtures/components/Topbar'
import { mockAgentSavedWorkflowSidebarFile } from '@e2e/fixtures/helpers/agentSavedWorkflowSidebarFile'
import { mockSavedWorkflowPersistence } from '@e2e/fixtures/utils/savedWorkflowPersistence'
import { loadSeedIntoActiveTab } from '@e2e/fixtures/utils/seedActiveTab'

import { zComfyWorkflow } from '@comfyorg/graph-model/workflowSchema'
import { turn, widget } from '@e2e/fixtures/helpers/miniMaxTurn'
import {
  workflowId,
  workflow,
  base,
  objectTypes,
  note,
  scenarios,
} from '@e2e/fixtures/data/agent/miniMaxMissing'

type SavedFile = ReturnType<typeof zComfyWorkflow.parse>

async function controls(page: Page, keys: string[]) {
  const entries = await Promise.all(
    keys.map(async (key) => {
      const matches = await widget(page, key).evaluateAll((elements) =>
        elements.map((element) => (element as HTMLInputElement).value),
      )
      return [key, matches]
    }),
  )
  return Object.fromEntries(entries)
}

function savedPair(file: SavedFile) {
  const node = file.nodes.find((n) => n.id === 1)
  return [
    node?.widgets_values,
    node && Object.hasOwn(node, 'widgets_values_named')
      ? node.widgets_values_named
      : false,
  ]
}

async function expectPlaceholder(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(() => {
        const node = window.app!.graph.nodes.find((n) => String(n.id) === '1')
        return (
          node?.has_errors === true &&
          !node.isVirtualNode &&
          !!node.last_serialization
        )
      }),
    )
    .toBe(true)
}

for (const {
  shape,
  attached,
  initial,
  definitions,
  before,
  after,
  expected,
} of scenarios) {
  const missing = initial === base
  const keys = Object.keys(after)
  const checkSeed = shape === 'object' ? async () => {} : expectPlaceholder
  const fieldName = missing ? 'widgets_values' : 'widgets_values_named'
  const readValues =
    shape === 'object'
      ? (file: SavedFile) =>
          objectTypes.map(
            (type) => file.nodes.find((n) => n.type === type)?.[fieldName],
          )
      : savedPair
  const attach = attached
    ? (page: Page, socket: AgentFollowerHostSocket) => turn(page, socket, false)
    : async () => {}

  const catalog = { types: { [note]: { widget_order: ['memo'] } } }
  const restoreHost = attached
    ? () => {}
    : (socket: AgentFollowerHostSocket, persisted: SavedFile) =>
        socket.addWorkflow(
          workflowId,
          new HostDoc(
            workflowId,
            { nodes: persisted.nodes, links: persisted.links },
            catalog,
          ),
        )

  test(
    `${shape} ${missing ? 'missing' : 'available'} ${attached ? 'attached' : 'detached'}`,
    {
      tag: ['@cloud', '@agent', '@vue-nodes'],
      annotation: {
        type: 'issue',
        description: 'https://linear.app/comfyorg/issue/FRONT-5304',
      },
    },
    async ({ page, agentFlagEnabled }) => {
      test.setTimeout(90000)
      const seed = workflow(shape)

      const host = new HostDoc(workflowId, structuredClone(seed), catalog)
      const socket = new AgentFollowerHostSocket(
        page,
        workflowId,
        host,
        'apply',
      )
      await socket.install()
      await bootAgentApp(page, agentFlagEnabled, {
        objectInfo: initial,
      })
      const saved = await mockSavedWorkflowPersistence(page, workflowId)
      await mockAgentSavedWorkflowSidebarFile(page, workflowId, saved)
      await loadSeedIntoActiveTab(page, seed)
      const field = (name: string) => widget(page, name)
      await expect(field('memo')).toBeVisible()
      await checkSeed(page)
      const topbar = new Topbar(page)
      const name = 'Motion test'
      await expect.poll(() => controls(page, keys)).toEqual(before)
      await topbar.saveWorkflowAs(name)
      async function checkFile(memo: string) {
        await expect.poll(() => saved.savedContent()).toContain(memo)
        const file = zComfyWorkflow.parse(
          JSON.parse(saved.savedContent() ?? '{}'),
        )
        expect(file.nodes.find((n) => n.type === note)?.widgets_values).toEqual(
          [memo],
        )
        expect(readValues(file)).toEqual(expected)
        return file
      }
      await checkFile('original')
      await attach(page, socket)
      await field('memo').fill('edited')
      await field('memo').blur()
      await page.keyboard.press('ControlOrMeta+s')
      const persisted = await checkFile('edited')
      await page.route('**/api/object_info', (route) =>
        route.fulfill({ json: definitions }),
      )
      restoreHost(socket, persisted)
      const beforeReload = socket.subscribeCount()
      const gets = saved.servedContentGets()
      await page.reload({ waitUntil: 'domcontentloaded' })
      await topbar.getWorkflowTab(name).click()
      await expect.poll(saved.servedContentGets).toBeGreaterThan(gets)
      await expect(field('memo')).toHaveValue('edited')
      await expect.poll(() => controls(page, keys)).toEqual(after)
      await turn(page, socket, true, beforeReload)
      await expect(field('memo')).toHaveValue('edited')
      await expect.poll(() => controls(page, keys)).toEqual(after)
    },
  )
}
