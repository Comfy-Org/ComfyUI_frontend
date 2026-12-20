import type { Locator } from '@playwright/test'
import { isPlainObject } from 'es-toolkit'

import { comfyExpect as expect } from '@e2e/fixtures/ComfyPage'
import promotedWorkflow from '@e2e/assets/subgraphs/subgraph-promoted-int-text-with-primitives.json' with { type: 'json' }
import { HostDoc } from '@e2e/fixtures/agentConversationHostDoc'
import { AgentFollowerHostSocket } from '@e2e/fixtures/agentFollowerHostSocket'
import {
  agentTest as test,
  bootAgentApp,
  mockAgentTurnApi,
  mockWorkflowPersistence,
} from '@e2e/fixtures/agentPanelFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { VueNodeHelpers } from '@e2e/fixtures/VueNodeHelpers'
import { loadSeedIntoActiveTab } from '@e2e/fixtures/utils/seedActiveTab'

const WORKFLOW_ID = 'a81718a4-02ae-41e6-ae85-c33b7bb880f6'
const THREAD_ID = 'd4c016c4-3b8c-44cf-97de-1ae27e43e718'
const MESSAGE_ID = '3818ba00-d772-4a3f-98c1-9312725b577d'
const HOST_ID = 1
const SOURCE_ID = 3
const TEXT_INPUT = 0

async function centerOf(locator: Locator) {
  const box = await locator.boundingBox()
  if (!box) throw new Error('Expected a visible connection dot')
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

test.describe(
  'Linking a missing promoted input in an Agent-bound subgraph',
  {
    tag: ['@cloud', '@agent', '@canvas', '@subgraph', '@vue-nodes'],
    annotation: {
      type: 'issue',
      description: 'https://github.com/Comfy-Org/ComfyUI_frontend/pull/24536',
    },
  },
  () => {
    test('keeps the visible text connection in the shared workflow', async ({
      page,
    }) => {
      const host = new HostDoc(
        WORKFLOW_ID,
        {
          ...promotedWorkflow,
          nodes: promotedWorkflow.nodes.map((node) =>
            node.id === HOST_ID
              ? {
                  ...node,
                  inputs: node.inputs.filter(({ name }) => name !== 'text'),
                }
              : node,
          ),
        },
        {
          types: {
            PrimitiveInt: { widget_order: ['value'] },
            PrimitiveString: { widget_order: ['value'] },
            EmptyLatentImage: {
              widget_order: ['width', 'height', 'batch_size'],
            },
            CLIPTextEncode: { widget_order: ['text'] },
          },
        },
      )
      const hostSocket = new AgentFollowerHostSocket(
        page,
        WORKFLOW_ID,
        host,
        'apply',
      )
      const vueNodes = new VueNodeHelpers(page)
      const panel = new AgentPanel(page)
      const textWidget = vueNodes
        .getNodeLocator(String(HOST_ID))
        .getByRole('textbox', { name: 'text', exact: true })

      await test.step('Bind a document whose host lacks the promoted text slot', async () => {
        await hostSocket.install()
        await bootAgentApp(page, true, {
          objectInfo: 'server',
          onboardingCompleted: true,
          beforeNavigate: async () => {
            await mockAgentTurnApi(page, {
              thread_id: THREAD_ID,
              message_id: MESSAGE_ID,
              workflow_id: WORKFLOW_ID,
            })
          },
        })
        await mockWorkflowPersistence(page, WORKFLOW_ID)
        await loadSeedIntoActiveTab(page, promotedWorkflow)
        await panel.open()
        await panel.sendMessage('Describe this workflow')
        await hostSocket.waitForSubscribe()
        hostSocket.send({
          type: 'agent_message_done',
          data: { thread_id: THREAD_ID, message_id: MESSAGE_ID },
        })

        expect(
          host.projection().nodes.find(({ id }) => Number(id) === HOST_ID),
        ).toMatchObject({
          inputs: [
            expect.objectContaining({ name: 'width' }),
            expect.objectContaining({ name: 'height' }),
          ],
        })
        await expect(textWidget).toBeVisible()
        await expect(textWidget).toBeEnabled()
      })

      await test.step('Wire the String source to the promoted text input', async () => {
        const output = vueNodes.getOutputSlotConnectionDot(String(SOURCE_ID), 0)
        const input = vueNodes.getInputSlotConnectionDot(
          String(HOST_ID),
          TEXT_INPUT,
        )
        await expect(output).toBeVisible()
        await expect(input).toBeVisible()
        const from = await centerOf(output)
        const to = await centerOf(input)
        await page.mouse.move(from.x, from.y)
        await page.mouse.down()
        await page.mouse.move(to.x, to.y, { steps: 12 })
        await page.mouse.up()

        await expect(textWidget).toBeVisible()
        await expect(textWidget).toBeDisabled()
      })

      await test.step('Verify the shared workflow retains the named link', async () => {
        await expect
          .poll(() => {
            const workflow = host.projection()
            const target = workflow.nodes.find(
              ({ id }) => Number(id) === HOST_ID,
            )
            const inputs = target?.inputs ?? []
            const targetSlot = inputs.findIndex(
              (input) => isPlainObject(input) && input.name === 'text',
            )
            const textInput = inputs[targetSlot]
            if (!isPlainObject(textInput)) return undefined
            return workflow.links.find(
              (link) =>
                Array.isArray(link) &&
                Number(link[1]) === SOURCE_ID &&
                link[2] === 0 &&
                Number(link[3]) === HOST_ID &&
                link[4] === targetSlot &&
                textInput.link === link[0],
            )
          })
          .toBeDefined()
      })
    })
  },
)
