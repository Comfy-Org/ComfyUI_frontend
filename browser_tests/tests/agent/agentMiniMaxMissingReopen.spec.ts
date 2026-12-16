import type { Page } from '@playwright/test'
import { expect } from '@playwright/test'

import { HostDoc } from '@e2e/fixtures/agentConversationHostDoc'
import { AgentFollowerHostSocket } from '@e2e/fixtures/agentFollowerHostSocket'
import {
  agentTest as test,
  bootAgentApp,
  mockAgentTurnApi
} from '@e2e/fixtures/agentPanelFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { Topbar } from '@e2e/fixtures/components/Topbar'
import { mockAgentSavedWorkflowSidebarFile } from '@e2e/fixtures/helpers/agentSavedWorkflowSidebarFile'
import { mockSavedWorkflowPersistence } from '@e2e/fixtures/utils/savedWorkflowPersistence'
import { loadSeedIntoActiveTab } from '@e2e/fixtures/utils/seedActiveTab'
import type { WorkflowJSON } from '@comfyorg/comfy-multi-player'
import type { ComfyNodeDef } from '@comfyorg/object-info-parser'

const workflowId = 'a7476100-0000-4000-8000-000000000001'
const context = 'MiniMaxH3MotionContext'
const trim = 'MiniMaxH3MotionContextTrim'
const note = 'UnrelatedNote'
const values = [
  { type: context, key: 'motion', value: 'pan left' },
  { type: trim, key: 'segment', value: 'last four frames' }
]
function definition(name: string, key: string): ComfyNodeDef {
  return {
    name,
    display_name: name,
    category: 'testing',
    description: '',
    python_module: 'testing',
    output_node: false,
    output: [],
    output_name: [],
    output_is_list: [],
    input: { required: { [key]: ['STRING', { default: 'unset' }] } }
  }
}
const base = { [note]: definition(note, 'memo') }
const restored = {
  ...base,
  [context]: definition(context, 'motion'),
  [trim]: definition(trim, 'segment')
}
function workflow(): WorkflowJSON {
  return {
    nodes: [
      ...values.map(({ type, key, value }) => ({
        type,
        widgets_values: { [key]: value }
      })),
      { type: note, widgets_values: ['original'] }
    ].map((node, i) => ({
      ...node,
      id: i + 1,
      pos: [80, 80 + i * 160],
      size: [300, 110],
      inputs: [],
      outputs: []
    })),
    links: []
  }
}
async function turn(
  page: Page,
  socket: AgentFollowerHostSocket,
  reopened: boolean
) {
  const message_id = reopened
    ? 'a7476100-0000-4000-8000-000000000004'
    : 'a7476100-0000-4000-8000-000000000002'
  const thread_id = reopened
    ? 'a7476100-0000-4000-8000-000000000005'
    : 'a7476100-0000-4000-8000-000000000003'
  await mockAgentTurnApi(page, {
    message_id,
    thread_id,
    workflow_id: workflowId
  })
  const panel = new AgentPanel(page)
  await panel.open()
  if (reopened) await panel.newChatButton.click()
  const before = socket.subscribeCount()
  const prompt = reopened
    ? 'Check the reopened workflow'
    : 'Check this workflow'
  await panel.sendMessage(prompt)
  await expect(panel.userMessageBubbles.last()).toHaveText(prompt)
  await expect.poll(() => socket.subscribeCount()).toBeGreaterThan(before)
  socket.send({ type: 'agent_message_done', data: { message_id, thread_id } })
  await panel.expectTurnSettled()
}
for (const scenario of [
  'missing attached',
  'missing detached',
  'available attached'
]) {
  test(
    scenario,
    {
      tag: ['@cloud', '@agent', '@vue-nodes'],
      annotation: {
        type: 'issue',
        description: 'https://linear.app/comfyorg/issue/FRONT-5304'
      }
    },
    async ({ page, agentFlagEnabled }) => {
      test.setTimeout(90000)
      const seed = workflow()
      const host = new HostDoc(workflowId, structuredClone(seed), {
        types: { [note]: { widget_order: ['memo'] } }
      })
      const socket = new AgentFollowerHostSocket(
        page,
        workflowId,
        host,
        'apply'
      )
      await socket.install()
      await bootAgentApp(page, agentFlagEnabled, {
        objectInfo: scenario.startsWith('missing') ? base : restored
      })
      const saved = await mockSavedWorkflowPersistence(page, workflowId)
      await mockAgentSavedWorkflowSidebarFile(page, workflowId, saved)
      await loadSeedIntoActiveTab(page, seed)
      const field = (name: string) =>
        page.getByRole('textbox', { name, exact: true })
      const topbar = new Topbar(page)
      const name = 'Motion test'
      for (const { key, value } of values) {
        if (scenario.startsWith('missing'))
          await expect(field(key)).toHaveCount(0)
        else await expect(field(key)).toHaveValue(value)
      }
      await topbar.saveWorkflowAs(name)
      async function checkFile(memo: string) {
        await expect.poll(() => saved.savedContent()).toContain(memo)
        const file: {
          nodes: Array<{
            type: string
            widgets_values: unknown
            widgets_values_named?: unknown
          }>
        } = JSON.parse(saved.savedContent() ?? '{}')
        for (const { type, key, value } of values) {
          const node = file.nodes.find((n) => n.type === type)
          // Registered nodes save a named map alongside positional values.
          // Missing shells retain the original object without an order.
          expect
            .soft(
              scenario === 'available attached'
                ? node?.widgets_values_named
                : node?.widgets_values,
              type + ' ' + memo
            )
            .toEqual({ [key]: value })
        }
      }
      await checkFile('original')
      if (scenario !== 'missing detached') await turn(page, socket, false)
      await field('memo').fill('edited')
      await field('memo').blur()
      await page.keyboard.press('ControlOrMeta+s')
      await checkFile('edited')
      await page.route('**/api/object_info', (route) =>
        route.fulfill({ json: restored })
      )
      const gets = saved.servedContentGets()
      await page.reload({ waitUntil: 'domcontentloaded' })
      await topbar.getWorkflowTab(name).click()
      await expect.poll(saved.servedContentGets).toBeGreaterThan(gets)
      await expect(field('memo')).toHaveValue('edited')
      for (const { key, value } of values)
        await expect.soft(field(key)).toHaveValue(value)
      await turn(page, socket, true)
      await expect(field('memo')).toHaveValue('edited')
      for (const { key, value } of values)
        await expect(field(key)).toHaveValue(value)
    }
  )
}
