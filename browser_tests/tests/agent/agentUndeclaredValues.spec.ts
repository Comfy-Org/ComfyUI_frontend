import type { ComfyNodeDef } from '@comfyorg/object-info-parser'
import { HostDoc } from '@e2e/fixtures/agentConversationHostDoc'
import { AgentFollowerHostSocket } from '@e2e/fixtures/agentFollowerHostSocket'
import {
  agentTest as test,
  bootAgentApp,
  mockAgentTurnApi,
} from '@e2e/fixtures/agentPanelFixture'
import { ComfyPage } from '@e2e/fixtures/ComfyPage'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { Topbar } from '@e2e/fixtures/components/Topbar'
import { autogrowThenMaskNodeDef } from '@e2e/fixtures/data/autogrowThenMaskNodeDef'
import { mockAgentSavedWorkflowSidebarFile } from '@e2e/fixtures/helpers/agentSavedWorkflowSidebarFile'
import { mockSavedWorkflowPersistence } from '@e2e/fixtures/utils/savedWorkflowPersistence'
import { loadSeedIntoActiveTab } from '@e2e/fixtures/utils/seedActiveTab'
import { VueNodeHelpers } from '@e2e/fixtures/VueNodeHelpers'
import { expect } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }

const type = 'SyntheticEnhancer'
// Autogrow suppresses the form even though both text values have names.
const def: ComfyNodeDef = {
  ...autogrowThenMaskNodeDef,
  name: type,
  display_name: type,
  input: {
    required: {
      ...autogrowThenMaskNodeDef.input?.required,
      prompt: ['STRING', { default: 'original' }],
      detail: ['STRING', { default: 'preserve me' }],
    },
  },
  input_order: { required: ['images', 'mask', 'prompt', 'detail'] },
}
const workflowId = '2f1a9b4e-3c7d-4e9a-9a1e-1c2d3e4f5a6b'
const thread_id = 'b1c9a7d2-5e4f-4a3b-9c1d-6e7f8a9b0c1d'
const message_id = 'd4e5f6a7-8b9c-4d0e-9f1a-2b3c4d5e6f7a'

// Synthetic coverage for https://linear.app/comfyorg/issue/FRONT-5442
test(
  'Agent preserves values without a declared widget form',
  { tag: ['@cloud', '@agent', '@widget', '@vue-nodes'] },
  async ({ page, request }) => {
    test.setTimeout(90000)
    const comfyPage = new ComfyPage(page, request)
    const seed = { nodes: [], links: [] }
    const host = new HostDoc(workflowId, seed, {
      types: { [type]: { widget_order: ['prompt', 'detail'] } },
    })
    const socket = new AgentFollowerHostSocket(page, workflowId, host, 'apply')
    await socket.install()
    await bootAgentApp(page, true, {
      vueNodes: true,
      objectInfo: { [type]: def },
      beforeNavigate: async (page) => {
        await mockAgentTurnApi(page, {
          thread_id,
          message_id,
          workflow_id: workflowId,
        })
      },
    })
    const persistence = await mockSavedWorkflowPersistence(page, workflowId)
    await mockAgentSavedWorkflowSidebarFile(page, workflowId, persistence)
    await loadSeedIntoActiveTab(page, seed)
    const panel = new AgentPanel(page)
    const topbar = new Topbar(page)
    await panel.open()
    await panel.composer.fill('hello')
    await panel.root
      .getByRole('button', { name: enMessages.agent.send })
      .click()
    await socket.waitForSubscribe()
    socket.send({ type: 'agent_message_done', data: { message_id, thread_id } })
    const id = await page.evaluate((type) => {
      const node = window.LiteGraph!.createNode(type)
      if (!node) throw new Error('Missing synthetic node')
      node.pos = [300, 300]
      window.app!.graph.add(node)
      return String(node.id)
    }, type)
    await expect
      .poll(() => socket.humanOpOutcomes().map((op) => op.outcome))
      .toEqual(['applied'])
    // The host uses catalog order to project the named values into a saved array.
    const probe = host
      .projection()
      .nodes.find((entry) => String(entry.id) === id)
    expect(probe, `Added node ${id} missing from host projection`).toBeDefined()
    expect(probe?.widgets_values).toEqual(['original', 'preserve me'])
    expect(probe?.widgets_values_form).toBeUndefined()
    const node = new VueNodeHelpers(page).getNodeLocator(id)
    const prompt = node.getByLabel('prompt', { exact: true })
    const detail = node.getByLabel('detail', { exact: true })
    socket.send(
      host.apply([
        {
          op: 'set_widget',
          node_id: Number(id),
          widget: 'prompt',
          value: 'accepted edit',
        },
      ]),
    )
    await expect(prompt).toHaveValue('accepted edit')
    const name = 'Undeclared values FRONT-5442'
    await topbar.saveWorkflowAs(name)
    await topbar.closeWorkflowTab(name)
    await expect(topbar.getWorkflowTab(name)).toHaveCount(0)
    const checkSavedValues = () => {
      const bytes = persistence.savedContent()
      if (!bytes) throw new Error('Missing saved workflow')
      expect(JSON.parse(bytes)).toMatchObject({
        nodes: [
          {
            id: Number(id),
            type,
            widgets_values: ['accepted edit', 'preserve me'],
          },
        ],
      })
    }
    checkSavedValues()
    const gets = persistence.servedContentGets()
    await comfyPage.workflow.openPersistedWorkflow(name)
    await expect.poll(persistence.servedContentGets).toBeGreaterThan(gets)

    await expect(prompt).toHaveValue('accepted edit')
    await expect(detail).toHaveValue('preserve me')
    const before = socket.subscribeCount()
    await panel.composer.fill('continue')
    await panel.root
      .getByRole('button', { name: enMessages.agent.send })
      .click()
    await expect.poll(() => socket.subscribeCount()).toBeGreaterThan(before)
    socket.send({ type: 'agent_message_done', data: { message_id, thread_id } })
    socket.rejectHumanBatches(1)
    await prompt.fill('declined')
    await prompt.press('Tab')
    await expect(
      comfyPage.toast.withText(
        /Your edit was rejected and was not saved.*prompt .*conflict/,
      ),
    ).toBeVisible()
    await expect(prompt).toHaveValue('accepted edit')
    await expect(detail).toHaveValue('preserve me')

    await topbar.saveWorkflowAs('After refusal FRONT-5442')
    expect(persistence.savedName()).toBe('After refusal FRONT-5442')
    checkSavedValues()
  },
)
