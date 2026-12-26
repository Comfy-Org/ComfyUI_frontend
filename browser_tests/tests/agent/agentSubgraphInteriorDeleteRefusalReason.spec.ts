import { zComfyWorkflow } from '@comfyorg/graph-model/workflowSchema'
import subgraphWorkflow from '@e2e/assets/subgraphs/agent-subgraph-with-two-promoted-widgets.json' with { type: 'json' }
import type { HostDoc } from '@e2e/fixtures/agentConversationHostDoc'
import { AgentFollowerHostSocket } from '@e2e/fixtures/agentFollowerHostSocket'
import {
  agentTest as test,
  bootAgentApp,
  mockAgentTurnApi,
  mockWorkflowPersistence,
} from '@e2e/fixtures/agentPanelFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { Topbar } from '@e2e/fixtures/components/Topbar'
import {
  AGENT_SUBGRAPH_HOST_ID,
  AGENT_SUBGRAPH_INTERIOR_TEXT_NODE_ID,
  AGENT_SUBGRAPH_WORKFLOW_ID,
  agentSubgraphHostDoc,
  agentSubgraphNodeDefs,
} from '@e2e/fixtures/data/agent/agentSubgraphFollower'
import { loadSeedIntoActiveTab } from '@e2e/fixtures/utils/seedActiveTab'
import {
  findErrorEvent,
  waitForCrashEnvelope,
} from '@e2e/fixtures/utils/sentryEnvelopeHelpers'
import { VueNodeHelpers } from '@e2e/fixtures/VueNodeHelpers'
import { expect } from '@playwright/test'

const HOST_ID = String(AGENT_SUBGRAPH_HOST_ID)
const INTERIOR_ID = String(AGENT_SUBGRAPH_INTERIOR_TEXT_NODE_ID)
const SENTRY_DSN = 'https://fe26003e2e@example.invalid/1'
const ENVELOPE_URL = 'https://example.invalid/api/1/envelope/*'
const DELETE_REFUSAL = 'Subgraph-interior node_delete has no wire op'

function documentInteriorIds(host: HostDoc): string[] {
  return (
    zComfyWorkflow.parse(host.projection()).definitions?.subgraphs ?? []
  ).flatMap((definition) => definition.nodes.map(({ id }) => String(id)))
}

// Sentry only starts in a production build, so this case needs a built
// frontend (`vite build` + `vite preview`, or the CI container); on a dev
// server no envelope is sent and it fails at the envelope wait.
// https://github.com/Comfy-Org/ComfyUI_frontend/pull/26003#discussion_r5046036773
test.describe(
  'Agent subgraph-interior delete refusal reason',
  { tag: ['@cloud', '@agent', '@subgraph', '@vue-nodes'] },
  () => {
    test('a held interior delete is reported as unbound, not replaced, when the user opens a new workflow', async ({
      page,
      agentFlagEnabled,
    }) => {
      test.setTimeout(60_000)
      await page.route(ENVELOPE_URL, (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          headers: { 'access-control-allow-origin': '*' },
          body: '{"id":"fe26003-e2e"}',
        }),
      )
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
          features: { sentry_dsn: SENTRY_DSN },
          beforeNavigate: async (page) => {
            await mockAgentTurnApi(page, {
              message_id: '26003000-0000-4000-8000-000000000002',
              thread_id: '26003000-0000-4000-8000-000000000003',
              workflow_id: AGENT_SUBGRAPH_WORKFLOW_ID,
            })
            await mockWorkflowPersistence(page, AGENT_SUBGRAPH_WORKFLOW_ID)
          },
        })
        await loadSeedIntoActiveTab(page, subgraphWorkflow)
        const agentPanel = new AgentPanel(page)
        await agentPanel.open()
        await agentPanel.sendMessage('Edit inside the subgraph')
        await socket.waitForSubscribe()
        await expect(nodes.getNodeLocator(HOST_ID)).toBeVisible()
      })

      await test.step('the agent connection drops and its resubscribe goes unanswered', async () => {
        socket.pauseSubscribes(AGENT_SUBGRAPH_WORKFLOW_ID)
        await socket.disconnect()
        await expect
          .poll(
            () =>
              socket
                .clientDocFrames()
                .filter(({ type }) => type === 'doc_subscribe').length,
          )
          .toBeGreaterThan(1)
      })

      await test.step('the user deletes a node inside the subgraph', async () => {
        await nodes.enterSubgraph(HOST_ID)
        await expect(nodes.getNodeLocator(INTERIOR_ID)).toBeVisible()
        await nodes.deleteNode(INTERIOR_ID)
        await expect(nodes.getNodeLocator(INTERIOR_ID)).toBeHidden()
      })

      const envelope = waitForCrashEnvelope(page, DELETE_REFUSAL)

      await test.step('the user opens a new workflow before the document catches up', async () => {
        await new Topbar(page).newWorkflowButton.click()
        await expect
          .poll(() => socket.clientDocFrames().map(({ type }) => type))
          .toContain('doc_unsubscribe')
      })

      await test.step('a second workflow keeps its matching interior node', async () => {
        await loadSeedIntoActiveTab(page, {
          ...subgraphWorkflow,
          id: '26003000-0000-4000-8000-000000000004',
        })
        await nodes.enterSubgraph(HOST_ID)
        await expect(nodes.getNodeLocator(INTERIOR_ID)).toBeVisible()
      })

      await test.step('the refusal names the lost binding', async () => {
        expect(findErrorEvent(await envelope).tags?.reason).toBe('doc_unbound')
      })

      await expect(nodes.getNodeLocator(INTERIOR_ID)).toBeVisible()

      await test.step('nothing was written to the shared document', () => {
        expect(
          socket
            .clientDocFrames()
            .flatMap(({ ops }) => ops)
            .filter((op) => op.includes('delete_node')),
        ).toEqual([])
        expect(documentInteriorIds(host)).toContain(INTERIOR_ID)
      })
    })
  },
)
