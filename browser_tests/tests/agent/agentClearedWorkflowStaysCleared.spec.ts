import { expect, mergeTests } from '@playwright/test'
import type { Page } from '@playwright/test'

import { agentConversationTest } from '@e2e/fixtures/agentConversationFixture'
import { Topbar } from '@e2e/fixtures/components/Topbar'
import type { RecordedGraphOperation } from '@e2e/fixtures/data/agent/recordedGraphOperation'
import { hostTelemetryFixture } from '@e2e/fixtures/hostTelemetryFixture'

const test = mergeTests(agentConversationTest, hostTelemetryFixture)
test.use({ crdtDebugEnabled: true })

const CASE = 'agent-rec-clear-workflow'

async function enableCrdtDebugPanel(page: Page): Promise<void> {
  await page.addInitScript(() => {
    localStorage.setItem('Comfy.Agent.CrdtDevPanel.open', 'true')
  })
}

async function appliedFrameCount(page: Page): Promise<number> {
  const outcomesCell = page
    .locator('[data-testid="crdt-dev-panel"] tr', { hasText: 'outcomes' })
    .locator('td')
    .nth(1)
  const applied = Number.parseInt(
    (await outcomesCell.innerText()).split('/')[1] ?? '',
    10,
  )
  return Number.isNaN(applied) ? -1 : applied
}

const MARKER_NODE_ID = 424242
const MARKER_ADD: RecordedGraphOperation = {
  op: 'add_node',
  node_id: MARKER_NODE_ID,
  class_type: 'CLIPTextEncode',
  pos: [0, 0],
  node: {
    id: MARKER_NODE_ID,
    type: 'CLIPTextEncode',
    pos: [0, 0],
    size: [240, 86],
    mode: 0,
    flags: {},
    order: 0,
    inputs: [{ link: null, name: 'clip', type: 'CLIP' }],
    outputs: [{ name: 'CONDITIONING', type: 'CONDITIONING', links: [] }],
    properties: {},
    widgets_values: [null],
  },
}

async function recordMountedNodes(page: Page): Promise<void> {
  await page.evaluate(() => {
    const mounted = new Set<string>()
    window.__mountedNodeIds = mounted
    const remember = (element: Element) => {
      const id = element.getAttribute('data-node-id')
      if (id !== null) mounted.add(id)
    }
    const collect = (root: ParentNode) => {
      for (const element of root.querySelectorAll('[data-node-id]'))
        remember(element)
    }
    collect(document)
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        const nodeIdWrittenOntoElementAlreadyInDom =
          record.type === 'attributes'
        if (nodeIdWrittenOntoElementAlreadyInDom) {
          if (record.target instanceof Element) remember(record.target)
          continue
        }
        for (const added of record.addedNodes)
          if (added instanceof Element) {
            remember(added)
            collect(added)
          }
      }
    })
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['data-node-id'],
    })
    window.__mountedNodeObserver = observer
  })
}

async function stopRecordingMountedNodes(page: Page): Promise<void> {
  await page.evaluate(() => {
    window.__mountedNodeObserver?.disconnect()
  })
}

async function mountedNodeIds(page: Page): Promise<string[]> {
  return await page.evaluate(() => {
    const mounted = window.__mountedNodeIds
    if (!mounted)
      throw new Error(
        'window.__mountedNodeIds is absent: recordMountedNodes() never ran, or a navigation wiped it',
      )
    return [...mounted].sort()
  })
}

test.describe(
  'A workflow the Agent cleared',
  { tag: ['@cloud', '@agent', '@vue-nodes'] },
  () => {
    test.use({
      conversationCase: CASE,
      replayTiming: 'recorded',
      telemetryEnabled: true,
    })

    test.beforeEach(async ({ page }) => enableCrdtDebugPanel(page))

    test('leaves the canvas empty of the node the same turn put on it', async ({
      agentConversation,
      hostTelemetryWithoutBuildStamp,
      page,
    }) => {
      test.setTimeout(90_000)
      const added = agentConversation.addedNodeIds()
      expect(added.length).toBeGreaterThan(0)

      await recordMountedNodes(page)
      await agentConversation.runTurns()

      await expect
        .poll(() =>
          hostTelemetryWithoutBuildStamp.find(
            ({ event, properties }) =>
              event === 'app:agent_graph_projection' &&
              typeof properties.removed_count === 'number' &&
              properties.removed_count > 0,
          ),
        )
        .toBeTruthy()

      await expect
        .poll(() => mountedNodeIds(page), {
          message:
            'positive control: the added nodes mounted, so an empty canvas proves the clear landed (PM-1755)',
        })
        .toEqual(expect.arrayContaining([...added]))
      await stopRecordingMountedNodes(page)

      await expect(agentConversation.vueNodes.nodes).toHaveCount(0)
      for (const id of added)
        await expect(agentConversation.vueNodes.getNodeLocator(id)).toHaveCount(
          0,
        )
    })

    test('is still empty after the user leaves the tab and comes back', async ({
      agentConversation,
      page,
    }) => {
      test.setTimeout(90_000)
      const added = agentConversation.addedNodeIds()
      expect(added.length).toBeGreaterThan(0)
      const topbar = new Topbar(page)
      const tabs = topbar.tabs

      await recordMountedNodes(page)
      await agentConversation.runTurns()
      await expect
        .poll(() => mountedNodeIds(page), {
          message:
            'positive control: the added nodes mounted, so an empty canvas proves the clear landed (PM-1755)',
        })
        .toEqual(expect.arrayContaining([...added]))
      await stopRecordingMountedNodes(page)
      await expect(agentConversation.vueNodes.nodes).toHaveCount(0)

      await expect(tabs).toHaveCount(1)
      await topbar.newWorkflowButton.click()
      await expect(tabs).toHaveCount(2)
      await expect(topbar.getTab(1).and(topbar.getActiveTab())).toBeVisible()

      const subscribes = agentConversation.subscribeCount()
      const appliedFrames = await appliedFrameCount(page)
      await topbar.getTab(0).click()
      await expect(topbar.getTab(0).and(topbar.getActiveTab())).toBeVisible()
      await expect
        .poll(() => agentConversation.subscribeCount(), {
          message:
            "returning re-subscribes the follower, replaying the bound document over the tab's snapshot; at least one more, since the blank tab may still subscribe late",
        })
        .toBeGreaterThanOrEqual(subscribes + 1)

      await expect
        .poll(() => appliedFrameCount(page))
        .toBeGreaterThanOrEqual(appliedFrames + 1)
      for (const id of added)
        await expect(agentConversation.vueNodes.getNodeLocator(id)).toHaveCount(
          0,
        )
      await expect(agentConversation.vueNodes.nodes).toHaveCount(0)

      agentConversation.pushHostOps([MARKER_ADD])
      await expect(
        agentConversation.vueNodes.getNodeLocator(String(MARKER_NODE_ID)),
      ).toBeVisible()

      for (const id of added)
        await expect(agentConversation.vueNodes.getNodeLocator(id)).toHaveCount(
          0,
        )
      await expect(agentConversation.vueNodes.nodes).toHaveCount(1)
    })
  },
)
