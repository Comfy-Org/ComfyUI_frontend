import { expect } from '@playwright/test'
import { HostDoc } from '@e2e/fixtures/agentConversationHostDoc'
import { AgentFollowerHostSocket } from '@e2e/fixtures/agentFollowerHostSocket'
import {
  agentTest as test,
  bootAgentApp,
  mockAgentTurnApi,
  mockWorkflowPersistence
} from '@e2e/fixtures/agentPanelFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { AgentExecutionHelper } from '@e2e/fixtures/helpers/AgentExecutionHelper'
import { VueNodeHelpers } from '@e2e/fixtures/VueNodeHelpers'
import {
  AGENT_SUBGRAPH_WORKFLOW_ID as workflowId,
  agentSubgraphNodeDefs
} from '@e2e/fixtures/data/agent/agentSubgraphFollower'
import { loadSeedIntoActiveTab } from '@e2e/fixtures/utils/seedActiveTab'
import template from '@e2e/assets/subgraphs/agent-subgraph-with-two-promoted-widgets.json' with { type: 'json' }
import messages from '@/locales/en/main.json' with { type: 'json' }

// https://github.com/Comfy-Org/ComfyUI_frontend/pull/25694
const definition = template.definitions.subgraphs[0]
const workflow = {
  ...template,
  last_node_id: 13,
  nodes: [12, 13].map((id, order) => ({
    ...template.nodes[0],
    id,
    order,
    pos: [300 + order * 350, 300],
    inputs: [],
    widgets_values: []
  })),
  definitions: {
    subgraphs: [
      {
        ...definition,
        inputs: [],
        outputs: [],
        links: [],
        nodes: [
          {
            ...definition.nodes[1],
            id: 7,
            inputs: [],
            outputs: [],
            widgets_values: [5, 'increment']
          }
        ]
      }
    ]
  }
}
const rejection = 'Widget edit was rejected and was not saved'

test(
  'Queue advances a shared interior seed silently while typing warns',
  { tag: ['@cloud', '@agent', '@subgraph', '@vue-nodes'] },
  async ({ page, agentFlagEnabled }) => {
    test.setTimeout(60000)
    const host = new HostDoc(workflowId, workflow, {
      types: { KSampler: { widget_order: ['seed', 'control_after_generate'] } }
    })
    const socket = new AgentFollowerHostSocket(page, workflowId, host)
    await socket.install()
    await page.setViewportSize({ width: 1920, height: 1280 })
    await bootAgentApp(page, agentFlagEnabled, {
      onboardingCompleted: true,
      settings: { 'Comfy.VueNodes.Enabled': true },
      objectInfo: {
        KSampler: {
          ...agentSubgraphNodeDefs.KSampler,
          output_node: true,
          output: [],
          output_name: [],
          output_is_list: [],
          input: {
            required: {
              seed: [
                'INT',
                { default: 0, min: 0, max: 1000, control_after_generate: true }
              ]
            }
          }
        }
      },
      beforeNavigate: async (page) => {
        await mockAgentTurnApi(page, {
          message_id: '25187000-0000-4000-8000-000000000002',
          thread_id: '25187000-0000-4000-8000-000000000003',
          workflow_id: workflowId
        })
        await mockWorkflowPersistence(page, workflowId)
      }
    })
    const execution = new AgentExecutionHelper(page, socket)
    await execution.install()
    await loadSeedIntoActiveTab(page, workflow)
    const panel = new AgentPanel(page)
    await panel.open()
    await panel.sendMessage('Inspect this workflow')
    await socket.waitForSubscribe()
    const nodes = new VueNodeHelpers(page)
    await expect(nodes.getNodeLocator('13')).toBeVisible()
    await nodes.enterSubgraph('12')
    const seed = page.getByRole('spinbutton', { name: 'seed', exact: true })
    await expect(seed).toHaveValue('5')
    const watch = await page.evaluateHandle((text) => {
      let seen = false
      const observer = new MutationObserver(() => {
        if (
          Array.from(
            document.querySelectorAll<HTMLElement>('[data-testid="toast"]')
          ).some((toast) => toast.innerText.includes(text))
        )
          seen = true
      })
      observer.observe(document.body, {
        childList: true,
        subtree: true,
        characterData: true
      })
      return () => {
        observer.disconnect()
        return seen
      }
    }, rejection)
    await page
      .getByRole('button', { name: messages.menu.run, exact: true })
      .click()
    await expect(seed).toHaveValue(String(5 + workflow.nodes.length))
    const jobId = execution.lastSubmittedJobId()
    await execution.startJob(jobId)
    await execution.completeJob(jobId, { nodeId: '12:7', filename: 'seed.png' })
    await expect(
      page.locator('img[src*="/api/view"][src*="seed.png"]')
    ).toBeVisible()
    expect(await watch.evaluate((stop) => stop()), rejection).toBe(false)
    await seed.fill('42')
    await seed.blur()
    await expect(page.getByTestId('toast').getByText(rejection)).toBeVisible()
  }
)
