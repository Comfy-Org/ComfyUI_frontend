import subgraphWorkflow from '@e2e/assets/subgraphs/agent-subgraph-with-two-promoted-widgets.json' with { type: 'json' }
import { AgentFollowerHostSocket } from '@e2e/fixtures/agentFollowerHostSocket'
import {
  agentTest as test,
  bootAgentApp,
  mockAgentTurnApi,
  mockWorkflowPersistence,
} from '@e2e/fixtures/agentPanelFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { deleteNode } from '@e2e/fixtures/data/agent/agentRemoteApply'
import {
  AGENT_SUBGRAPH_HOST_ID,
  AGENT_SUBGRAPH_WORKFLOW_ID,
  agentSubgraphHostDoc,
  agentSubgraphNodeDefs,
} from '@e2e/fixtures/data/agent/agentSubgraphFollower'
import { loadSeedIntoActiveTab } from '@e2e/fixtures/utils/seedActiveTab'
import { VueNodeHelpers } from '@e2e/fixtures/VueNodeHelpers'
import type { Page } from '@playwright/test'
import { expect } from '@playwright/test'

import type { LGraphCanvas } from '@/lib/litegraph/src/LGraphCanvas'

// https://github.com/Comfy-Org/ComfyUI_frontend/pull/26084#discussion_r5060651557
// The agent deletes the only instance of a subgraph while a second view is
// inside its definition and cannot leave. The graph refuses the removal, so
// the node stays. Closing that view must replay the deletion rather than
// leave the canvas holding a node the document has deleted.

type ViewWindow = Window & {
  __stuckView?: LGraphCanvas
  __leaveAttempts?: number
}

const HOST_ID = String(AGENT_SUBGRAPH_HOST_ID)

/** Opens a second, input-disabled view inside the host's definition whose
 * every attempt to leave it throws. The main canvas stays on the root. */
function openStuckView(page: Page) {
  return page.evaluate((hostId) => {
    const win = window as ViewWindow
    const root = window.app!.graph
    const host = root.nodes.find((node) => String(node.id) === hostId)
    if (!host?.isSubgraphNode()) throw new Error('Missing subgraph host')
    const element = document.createElement('canvas')
    element.width = 800
    element.height = 600
    element.style.cssText =
      'position:fixed;bottom:0;right:0;width:320px;pointer-events:none'
    document.body.append(element)
    const view = new window.LGraphCanvas!(element, root, { skip_events: true })
    view.openSubgraph(host.subgraph, host)
    if (view.graph !== host.subgraph) throw new Error('View did not enter')
    win.__leaveAttempts = 0
    view.setGraph = () => {
      win.__leaveAttempts = (win.__leaveAttempts ?? 0) + 1
      throw new Error('Cannot leave')
    }
    win.__stuckView = view
  }, HOST_ID)
}

/** Closes the second view the way a disposed canvas does. */
function closeStuckView(page: Page) {
  return page.evaluate(() => {
    const win = window as ViewWindow
    const view = win.__stuckView!
    delete (view as Partial<LGraphCanvas>).setGraph
    view.stopRendering()
    view.unbindEvents()
    view.graph?.detachCanvas(view)
    view.canvas.remove()
    delete win.__stuckView
  })
}

test.describe(
  'Agent delete refused by an open subgraph view',
  { tag: ['@cloud', '@agent', '@subgraph', '@vue-nodes'] },
  () => {
    test('the deletion is replayed when the view that refused it closes', async ({
      page,
      agentFlagEnabled,
    }) => {
      const host = agentSubgraphHostDoc()
      const socket = new AgentFollowerHostSocket(
        page,
        AGENT_SUBGRAPH_WORKFLOW_ID,
        host,
        'hold',
      )
      await socket.install()
      const nodes = new VueNodeHelpers(page)

      await test.step('open the bound workflow', async () => {
        await page.setViewportSize({ width: 1920, height: 1280 })
        await bootAgentApp(page, agentFlagEnabled, {
          onboardingCompleted: true,
          settings: { 'Comfy.VueNodes.Enabled': true },
          objectInfo: agentSubgraphNodeDefs,
          beforeNavigate: async (page) => {
            await mockAgentTurnApi(page, {
              message_id: '26084655-0000-4000-8000-000000000001',
              thread_id: '26084655-0000-4000-8000-000000000002',
              workflow_id: AGENT_SUBGRAPH_WORKFLOW_ID,
            })
            await mockWorkflowPersistence(page, AGENT_SUBGRAPH_WORKFLOW_ID)
          },
        })
        await loadSeedIntoActiveTab(page, subgraphWorkflow)
        const agentPanel = new AgentPanel(page)
        await agentPanel.open()
        await agentPanel.sendMessage('Delete the subgraph')
        await socket.waitForSubscribe()
        await expect(nodes.getNodeLocator(HOST_ID)).toBeVisible()
      })

      await test.step('a second view inside the definition refuses the agent delete', async () => {
        await openStuckView(page)
        socket.send(host.apply([deleteNode(AGENT_SUBGRAPH_HOST_ID)]))
        await expect
          .poll(() =>
            page.evaluate(() => (window as ViewWindow).__leaveAttempts),
          )
          .toBe(2)
        await expect(nodes.getNodeLocator(HOST_ID)).toBeVisible()
      })

      await test.step('closing that view replays the deletion', async () => {
        await closeStuckView(page)
        await expect(nodes.getNodeLocator(HOST_ID)).toBeHidden()
        await expect(nodes.nodes).toHaveCount(0)
      })
    })
  },
)
