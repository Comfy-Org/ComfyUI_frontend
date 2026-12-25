import subgraphWorkflow from '@e2e/assets/subgraphs/agent-subgraph-with-two-promoted-widgets.json' with { type: 'json' }
import {
  agentTest,
  bootAgentApp,
  mockAgentTurnApi,
  mockWorkflowPersistence,
} from '@e2e/fixtures/agentPanelFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import {
  AGENT_SUBGRAPH_CLIP_SOURCE_ID,
  AGENT_SUBGRAPH_HOST_ID,
  AGENT_SUBGRAPH_INTERIOR_EDITED_STEPS,
  AGENT_SUBGRAPH_INTERIOR_INITIAL_STEPS,
  AGENT_SUBGRAPH_WORKFLOW_ID,
  agentSubgraphNodeDefs,
  agentSubgraphRenumberedInteriorFrames,
  agentSubgraphReorderedInteriorFrames,
} from '@e2e/fixtures/data/agent/agentSubgraphFollower'
import { loadSeedIntoActiveTab } from '@e2e/fixtures/utils/seedActiveTab'
import { subscribeAgentWorkflow } from '@e2e/fixtures/utils/subscribeAgentWorkflow'
import { nextFrame } from '@e2e/fixtures/utils/timing'
import { VueNodeHelpers } from '@e2e/fixtures/VueNodeHelpers'
import { webSocketFixture } from '@e2e/fixtures/ws'
import { expect, mergeTests } from '@playwright/test'
import type { WebSocketRoute } from '@playwright/test'

const test = mergeTests(agentTest, webSocketFixture)

function sendFrames(socket: WebSocketRoute, frames: readonly unknown[]) {
  for (const frame of frames) socket.send(JSON.stringify(frame))
}

test.describe(
  'Agent subgraph interior order',
  {
    tag: ['@cloud', '@agent', '@subgraph', '@widget', '@vue-nodes'],
  },
  () => {
    test.use({ connectWebSocketToServer: false })

    test('lands an interior edit on the matching node when canvas order differs', async ({
      page,
      getAgentSocket,
    }) => {
      const nodes = new VueNodeHelpers(page)
      const samplerSteps = nodes
        .getNodeByTitle('KSampler')
        .getByRole('spinbutton', { name: 'steps', exact: true })

      await test.step('open the workflow on the canvas', async () => {
        await page.setViewportSize({ width: 1920, height: 1280 })
        await bootAgentApp(page, true, {
          onboardingCompleted: true,
          objectInfo: agentSubgraphNodeDefs,
          beforeNavigate: async (page) => {
            await mockAgentTurnApi(page, {
              message_id: '9d3c2b1a-8f7e-4d6c-b5a4-3e2f1d0c9b8a',
              thread_id: '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d',
              workflow_id: AGENT_SUBGRAPH_WORKFLOW_ID,
            })
            await mockWorkflowPersistence(page, AGENT_SUBGRAPH_WORKFLOW_ID)
          },
        })
        await loadSeedIntoActiveTab(page, subgraphWorkflow)
      })

      const socket = await test.step('send an Agent turn', async () => {
        const agentPanel = new AgentPanel(page)
        await agentPanel.open()
        const opened = await getAgentSocket()
        await subscribeAgentWorkflow({
          agentPanel,
          socket: opened,
          workflowId: AGENT_SUBGRAPH_WORKFLOW_ID,
          prompt: 'Raise the sampler steps',
        })
        return opened
      })

      const frames = agentSubgraphReorderedInteriorFrames()

      await test.step('the Agent document arrives with interiors reordered', async () => {
        for (const frame of frames.initial) socket.send(JSON.stringify(frame))
        await expect(
          nodes.getNodeLocator(String(AGENT_SUBGRAPH_CLIP_SOURCE_ID)),
        ).toBeVisible()
      })

      await test.step('the user opens the subgraph', async () => {
        await nodes.enterSubgraph(String(AGENT_SUBGRAPH_HOST_ID))
        await nextFrame(page)
        await expect(samplerSteps).toHaveValue(
          String(AGENT_SUBGRAPH_INTERIOR_INITIAL_STEPS),
        )
      })

      await test.step('the Agent steps edit lands on the KSampler', async () => {
        socket.send(JSON.stringify(frames.stepsEdit))
        await expect(samplerSteps).toHaveValue(
          String(AGENT_SUBGRAPH_INTERIOR_EDITED_STEPS),
        )
      })
    })

    test('lands an interior edit on the same-type node when the canvas re-numbered and reordered interiors', async ({
      page,
      getAgentSocket,
    }) => {
      const nodes = new VueNodeHelpers(page)
      const samplerSteps = nodes
        .getNodeByTitle('KSampler')
        .getByRole('spinbutton', { name: 'steps', exact: true })

      await test.step('open the workflow on the canvas', async () => {
        await page.setViewportSize({ width: 1920, height: 1280 })
        await bootAgentApp(page, true, {
          onboardingCompleted: true,
          objectInfo: agentSubgraphNodeDefs,
          beforeNavigate: async (page) => {
            await mockAgentTurnApi(page, {
              message_id: '9d3c2b1a-8f7e-4d6c-b5a4-3e2f1d0c9b8a',
              thread_id: '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d',
              workflow_id: AGENT_SUBGRAPH_WORKFLOW_ID,
            })
            await mockWorkflowPersistence(page, AGENT_SUBGRAPH_WORKFLOW_ID)
          },
        })
        await loadSeedIntoActiveTab(page, subgraphWorkflow)
      })

      const socket = await test.step('send an Agent turn', async () => {
        const agentPanel = new AgentPanel(page)
        await agentPanel.open()
        const opened = await getAgentSocket()
        await subscribeAgentWorkflow({
          agentPanel,
          socket: opened,
          workflowId: AGENT_SUBGRAPH_WORKFLOW_ID,
          prompt: 'Raise the sampler steps',
        })
        return opened
      })

      const frames = agentSubgraphRenumberedInteriorFrames()

      await test.step('the Agent document arrives with interiors re-numbered and reordered', async () => {
        sendFrames(socket, frames.initial)
        await expect(
          nodes.getNodeLocator(String(AGENT_SUBGRAPH_CLIP_SOURCE_ID)),
        ).toBeVisible()
      })

      await test.step('the user opens the subgraph', async () => {
        await nodes.enterSubgraph(String(AGENT_SUBGRAPH_HOST_ID))
        await nextFrame(page)
        await expect(samplerSteps).toHaveValue(
          String(AGENT_SUBGRAPH_INTERIOR_INITIAL_STEPS),
        )
      })

      await test.step('the Agent steps edit lands on the KSampler', async () => {
        socket.send(JSON.stringify(frames.stepsEdit))
        await expect(samplerSteps).toHaveValue(
          String(AGENT_SUBGRAPH_INTERIOR_EDITED_STEPS),
        )
      })
    })
  },
)
