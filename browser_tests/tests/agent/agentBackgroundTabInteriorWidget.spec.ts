import type { Page } from '@playwright/test'
import { expect } from '@playwright/test'

import { zComfyWorkflow } from '@comfyorg/graph-model/workflowSchema'
import type { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'

import type { HostDoc } from '@e2e/fixtures/agentConversationHostDoc'
import { AgentFollowerHostSocket } from '@e2e/fixtures/agentFollowerHostSocket'
import {
  agentTest as test,
  bootAgentApp,
  mockAgentTurnApi,
  mockWorkflowPersistence
} from '@e2e/fixtures/agentPanelFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { Topbar } from '@e2e/fixtures/components/Topbar'
import { VueNodeHelpers } from '@e2e/fixtures/VueNodeHelpers'
import {
  AGENT_SUBGRAPH_HOST_ID,
  AGENT_SUBGRAPH_INTERIOR_TEXT_NODE_ID,
  AGENT_SUBGRAPH_WORKFLOW_ID,
  agentSubgraphHostDoc,
  agentSubgraphNodeDefs
} from '@e2e/fixtures/data/agent/agentSubgraphFollower'
import { loadSeedIntoActiveTab } from '@e2e/fixtures/utils/seedActiveTab'
import subgraphWorkflow from '@e2e/assets/subgraphs/agent-subgraph-with-two-promoted-widgets.json' with { type: 'json' }

// Found while landing https://github.com/Comfy-Org/ComfyUI_frontend/pull/25395:
// a widget write from inside the bound workflow's subgraph, arriving while the
// canvas already shows another tab, was sent with no subgraph path. The
// fixture's root host and interior KSampler are both node 11, so a pathless
// write names the wrong node, or (as for the text node here) none at all.

const HOST_ID = String(AGENT_SUBGRAPH_HOST_ID)
const INTERIOR_ID = String(AGENT_SUBGRAPH_INTERIOR_TEXT_NODE_ID)
const EDITED_TEXT = 'a photo of a lighthouse at dusk'

type WorkflowActions = Pick<
  ReturnType<typeof useWorkflowStore>,
  '$onAction' | 'activeWorkflow'
>

function documentInteriorText(host: HostDoc): unknown {
  const definitions =
    zComfyWorkflow.parse(host.projection()).definitions?.subgraphs ?? []
  for (const definition of definitions) {
    const node = definition.nodes.find(({ id }) => String(id) === INTERIOR_ID)
    if (node && Array.isArray(node.widgets_values))
      return node.widgets_values[0]
  }
  return undefined
}

async function openBoundWorkflow(
  page: Page,
  agentFlagEnabled: boolean,
  hostSocket: AgentFollowerHostSocket
): Promise<void> {
  await page.setViewportSize({ width: 1920, height: 1280 })
  await bootAgentApp(page, agentFlagEnabled, {
    onboardingCompleted: true,
    settings: { 'Comfy.VueNodes.Enabled': true },
    objectInfo: agentSubgraphNodeDefs,
    beforeNavigate: async (page) => {
      await mockAgentTurnApi(page, {
        message_id: '25474000-0000-4000-8000-000000000002',
        thread_id: '25474000-0000-4000-8000-000000000003',
        workflow_id: AGENT_SUBGRAPH_WORKFLOW_ID
      })
      await mockWorkflowPersistence(page, AGENT_SUBGRAPH_WORKFLOW_ID)
    }
  })
  await loadSeedIntoActiveTab(page, subgraphWorkflow)
  const agentPanel = new AgentPanel(page)
  await agentPanel.open()
  await agentPanel.sendMessage('Edit inside the subgraph')
  await hostSocket.waitForSubscribe()
  await expect(new VueNodeHelpers(page).getNodeLocator(HOST_ID)).toBeVisible()
}

/**
 * Arms a write to the bound tab's interior text widget that lands while the
 * next tab switch has already put the other tab's graph on the canvas but
 * has not yet made it the active workflow — the window a late async widget
 * callback (an upload finishing, a model list refreshing) falls into.
 */
function armLateInteriorWrite(page: Page, value: string): Promise<void> {
  return page.evaluate(
    ({ interiorId, value }) => {
      const isWorkflowActions = (value: unknown): value is WorkflowActions =>
        typeof value === 'object' &&
        value !== null &&
        '$onAction' in value &&
        typeof value.$onAction === 'function'
      const store = window.app!.extensionManager.workflow
      if (!isWorkflowActions(store))
        throw new Error('workflow store exposes no actions')
      const bound = store.activeWorkflow
      const boundGraph = bound?.graph
      if (!bound || !boundGraph) throw new Error('no bound workflow graph')
      const interior = [...boundGraph.subgraphs.values()]
        .flatMap((subgraph) => subgraph.nodes)
        .find((node) => String(node.id) === interiorId)
      const widget = interior?.widgets?.find(({ name }) => name === 'text')
      if (!widget) throw new Error('no interior text widget')
      let fired = false
      store.$onAction(({ name, args }) => {
        if (fired || name !== 'openWorkflow' || args[0] === bound) return
        if (window.app!.rootGraph === boundGraph) return
        fired = true
        widget.value = value
        window.__lateInteriorWriteFired = true
      })
    },
    { interiorId: INTERIOR_ID, value }
  )
}

declare global {
  interface Window {
    __lateInteriorWriteFired?: boolean
  }
}

test.describe(
  'Agent widget write from the bound tab subgraph during a tab switch',
  { tag: ['@cloud', '@agent', '@subgraph', '@vue-nodes'] },
  () => {
    test('reaches the intended interior node in the shared document', async ({
      page,
      agentFlagEnabled
    }) => {
      test.setTimeout(90_000)
      const host = agentSubgraphHostDoc()
      const hostSocket = new AgentFollowerHostSocket(
        page,
        AGENT_SUBGRAPH_WORKFLOW_ID,
        host,
        'hold'
      )
      await hostSocket.install()
      const nodes = new VueNodeHelpers(page)
      const topbar = new Topbar(page)

      await test.step('open the bound workflow', () =>
        openBoundWorkflow(page, agentFlagEnabled, hostSocket))

      expect(documentInteriorText(host)).not.toBe(EDITED_TEXT)

      await test.step('an interior widget write lands while the user switches to a new tab', async () => {
        await armLateInteriorWrite(page, EDITED_TEXT)
        await topbar.newWorkflowButton.click()
        await expect(topbar.getTab(1).and(topbar.getActiveTab())).toBeVisible()
        expect(
          await page.evaluate(() => window.__lateInteriorWriteFired === true)
        ).toBe(true)
      })

      await test.step('the write is sent routed through the subgraph host', async () => {
        await expect
          .poll(() =>
            hostSocket
              .heldClientOps()
              .filter(({ op }) => op === 'set_widget')
              .map((op) => ({
                node_id: 'node_id' in op ? String(op.node_id) : null,
                path: 'path' in op ? op.path : undefined
              }))
          )
          .toEqual([{ node_id: INTERIOR_ID, path: [HOST_ID, INTERIOR_ID] }])
      })

      await test.step('the document holds the value on the interior node', () => {
        while (hostSocket.heldClientOps().length > 0)
          hostSocket.releaseHeldClientOps()
        expect(
          hostSocket
            .humanOpOutcomes()
            .filter(({ outcome }) => outcome === 'rejected')
        ).toEqual([])
        expect(documentInteriorText(host)).toBe(EDITED_TEXT)
      })

      await test.step('returning to the bound tab shows the value on the subgraph node', async () => {
        await topbar.getTab(0).click()
        await expect(topbar.getTab(0).and(topbar.getActiveTab())).toBeVisible()
        await expect(
          nodes
            .getNodeLocator(HOST_ID)
            .getByRole('textbox', { name: 'text', exact: true })
        ).toHaveValue(EDITED_TEXT)
      })
    })
  }
)
