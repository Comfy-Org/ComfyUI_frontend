import { expect } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }

import { agentTest as test } from '@e2e/tests/agent/agentPanelMocks'

const LOCATOR_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:\d+$/i

test.describe(
  'Agent selection node ids for nested nodes (PM-680)',
  { tag: ['@cloud', '@agent'] },
  () => {
    test.use({ objectInfo: 'server' })

    test('sends the locator-qualified id for a node selected inside a subgraph', async ({
      agentPanel,
      comfyPage,
      postedMessages
    }) => {
      await test.step('Create and enter a subgraph containing a KSampler', async () => {
        await comfyPage.nodeOps.clearGraph()
        const ksampler = await comfyPage.nodeOps.addNode(
          'KSampler',
          undefined,
          {
            x: 400,
            y: 300
          }
        )
        await comfyPage.nextFrame()

        const subgraphNode = await ksampler.convertToSubgraph()
        await subgraphNode.navigateIntoSubgraph()
        await comfyPage.nextFrame()
        await expect.poll(() => comfyPage.subgraph.isInSubgraph()).toBe(true)
      })

      const panel = agentPanel.root

      const interior =
        await test.step('Compose a message and stage the interior node reference', async () => {
          await agentPanel.open()
          await panel.getByRole('textbox').click()
          await comfyPage.page.keyboard.type('What does this node do?')

          await panel
            .getByRole('button', { name: enMessages.agent.addToPrompt })
            .click()
          await comfyPage.page
            .getByRole('menuitem', { name: enMessages.agent.nodes })
            .click()
          await expect(
            comfyPage.page.getByTestId('node-selection-mode-banner')
          ).toBeVisible()

          const interior = await comfyPage.nodeOps.getNodeRefById('1')
          const [{ x, y }, { width, height }] = await Promise.all([
            interior.getPosition(),
            interior.getSize()
          ])
          await comfyPage.canvasOps.mouseClickAt({
            x: x + width / 2,
            y: y + height / 2
          })
          await expect(
            panel.getByRole('button', {
              name: `Remove KSampler #${interior.id} reference`
            })
          ).toBeVisible()
          return interior
        })

      await test.step('Send the message and verify its locator-qualified selection', async () => {
        await panel
          .getByRole('button', { name: enMessages.agent.send, exact: true })
          .click()
        await expect.poll(() => postedMessages.length).toBe(1)

        const sent = JSON.parse(postedMessages[0]) as {
          selection?: { node_ids?: string[] }
        }
        const nodeIds = sent.selection?.node_ids ?? []
        expect(nodeIds).toHaveLength(1)
        expect(nodeIds[0]).toMatch(LOCATOR_ID)
        expect(nodeIds[0]).not.toBe(String(interior.id))
        expect(nodeIds[0]?.endsWith(`:${interior.id}`)).toBe(true)
      })
    })
  }
)
