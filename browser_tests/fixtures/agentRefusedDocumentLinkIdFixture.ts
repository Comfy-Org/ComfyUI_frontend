import { expect } from '@playwright/test'

import { HostDoc } from '@e2e/fixtures/agentConversationHostDoc'
import type { HostFrame } from '@e2e/fixtures/agentConversationHostDoc'
import { AgentFollowerHostSocket } from '@e2e/fixtures/agentFollowerHostSocket'
import {
  BLANK_WORKFLOW,
  agentTest,
  bootAgentApp,
  loadIntoBootWorkflow,
  mockAgentTurnApi,
  mockWorkflowPersistence,
} from '@e2e/fixtures/agentPanelFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import {
  MESSAGE_ID,
  SEED_NODES,
  THREAD_ID,
  WORKFLOW_ID,
  catalog,
  nodeDefs,
  seed,
} from '@e2e/fixtures/data/agent/refusedDocumentLinkId'
import { VueNodeHelpers } from '@e2e/fixtures/VueNodeHelpers'

export interface RefusedLinkFollower {
  host: HostDoc
  hostSocket: AgentFollowerHostSocket
  releaseHumanUpdates: () => void
  vueNodes: VueNodeHelpers
  docOps: () => string[]
  expectNodesVisible: (ids: number[]) => Promise<void>
}

export const refusedLinkTest = agentTest.extend<{
  refusedLinkFollower: RefusedLinkFollower
}>({
  refusedLinkFollower: async ({ page, agentFlagEnabled }, use) => {
    const host = new HostDoc(WORKFLOW_ID, seed, catalog)
    const humanUpdates: HostFrame[] = []
    const hostSocket = new AgentFollowerHostSocket(
      page,
      WORKFLOW_ID,
      host,
      'apply',
      (frame) => humanUpdates.push(frame),
    )
    await hostSocket.install()
    await page.setViewportSize({ width: 1920, height: 1280 })
    await bootAgentApp(page, agentFlagEnabled, {
      objectInfo: nodeDefs,
      settings: { 'Comfy.Graph.CanvasInfo': false },
      beforeNavigate: async (page) => {
        await mockAgentTurnApi(page, {
          thread_id: THREAD_ID,
          message_id: MESSAGE_ID,
          workflow_id: WORKFLOW_ID,
        })
        await mockWorkflowPersistence(page, WORKFLOW_ID)
      },
    })
    await loadIntoBootWorkflow(page, BLANK_WORKFLOW)

    const agentPanel = new AgentPanel(page)
    await agentPanel.open()
    await agentPanel.sendMessage('wire the sources into the sinks')
    await hostSocket.waitForSubscribe()

    const vueNodes = new VueNodeHelpers(page)
    const expectNodesVisible = async (ids: number[]): Promise<void> => {
      for (const id of ids)
        await expect(vueNodes.getNodeLocator(String(id))).toBeVisible({
          timeout: 30_000,
        })
    }
    await expectNodesVisible(SEED_NODES)

    const docOps = () =>
      hostSocket
        .clientDocFrames()
        .filter((frame) => frame.type === 'doc_ops')
        .flatMap((frame) => frame.ops)

    await use({
      host,
      hostSocket,
      releaseHumanUpdates: () => {
        humanUpdates.splice(0).forEach((frame) => hostSocket.send(frame))
      },
      vueNodes,
      docOps,
      expectNodesVisible,
    })
  },
})
