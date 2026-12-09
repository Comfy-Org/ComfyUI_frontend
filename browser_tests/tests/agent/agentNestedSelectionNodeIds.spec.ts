import { expect } from '@playwright/test'

import { agentTest as test, sentTurn } from '@e2e/tests/agent/agentPanelMocks'

test.describe(
  'Agent selection node ids for nested nodes (PM-680)',
  {
    tag: ['@cloud', '@agent'],
    annotation: {
      type: 'issue',
      description: 'https://github.com/Comfy-Org/cloud/issues/18070'
    }
  },
  () => {
    test.use({ objectInfo: 'server' })

    test('sends one instance address per copy of a subgraph placed twice', async ({
      agentPanel,
      comfyPage,
      postedMessages
    }) => {
      await comfyPage.workflow.loadWorkflow(
        'subgraphs/shared-definition-two-hosts-promoted-text'
      )
      await agentPanel.open()
      await agentPanel.composer.click()
      await comfyPage.page.keyboard.type('What do these nodes do?')

      const interiorIds: string[] = []
      for (const hostId of ['11', '12']) {
        await test.step(`Stage the interior KSampler of instance ${hostId}`, async () => {
          const host = await comfyPage.nodeOps.getNodeRefById(hostId)
          await comfyPage.subgraph.enterSubgraph(host)

          await agentPanel.enterNodeSelectionMode()
          const [interior] = await comfyPage.nodeOps.getNodeRefsByType(
            'KSampler',
            true
          )
          interiorIds.push(String(interior.id))
          await interior.centerOnNode()
          const [{ x, y }, { width, height }] = await Promise.all([
            interior.getPosition(),
            interior.getSize()
          ])
          await comfyPage.canvasOps.mouseClickAt({
            x: x + width / 2,
            y: y + height / 2
          })
          await expect(
            agentPanel.root.getByRole('button', {
              name: `Remove KSampler #${hostId}/${interior.id} reference`
            })
          ).toBeVisible()
          await agentPanel.exitNodeSelectionMode()
          await comfyPage.subgraph.exitViaBreadcrumb()
        })
      }

      await test.step('Both instances stay staged as separate chips', async () => {
        await expect(
          agentPanel.root.getByRole('button', {
            name: /^Remove KSampler #\S+ reference$/
          })
        ).toHaveCount(2)
      })

      await test.step('Send and verify one instance address per copy', async () => {
        await agentPanel.sendButton.click()
        await expect.poll(() => postedMessages.length).toBe(1)
        expect(interiorIds[1]).toBe(interiorIds[0])
        expect(sentTurn(postedMessages).selection?.node_ids).toEqual([
          `11/${interiorIds[0]}`,
          `12/${interiorIds[0]}`
        ])
      })
    })
  }
)
