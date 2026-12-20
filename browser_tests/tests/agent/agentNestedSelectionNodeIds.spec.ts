import { expect } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }

import { agentTest as test, sentTurn } from '@e2e/tests/agent/agentPanelMocks'

test.describe(
  'Agent selection node ids for nested nodes (PM-680)',
  {
    tag: ['@cloud', '@agent'],
    annotation: {
      type: 'issue',
      description: 'https://github.com/Comfy-Org/cloud/issues/18070',
    },
  },
  () => {
    test.use({
      objectInfo: 'server',
      viewport: { width: 1440, height: 900 },
      initialSettings: { 'Comfy.Canvas.SelectionToolbox': true },
    })

    test('sends one instance address per copy of a subgraph placed twice', async ({
      agentPanel,
      comfyPage,
      postedMessages,
    }) => {
      await comfyPage.workflow.loadWorkflow(
        'subgraphs/shared-definition-two-hosts-promoted-text',
      )
      await agentPanel.open()
      await agentPanel.composer.click()
      await comfyPage.page.keyboard.type('What do these nodes do?')

      const interiorIds: string[] = []
      for (const hostId of ['11', '12']) {
        await test.step(`Stage the interior KSampler of instance ${hostId}`, async () => {
          const host = await comfyPage.nodeOps.getNodeRefById(hostId)
          await host.centerOnNode()
          await comfyPage.subgraph.enterSubgraph(host)

          await agentPanel.enterNodeSelectionMode()
          const [interior] = await comfyPage.nodeOps.getNodeRefsByType(
            'KSampler',
            true,
          )
          interiorIds.push(String(interior.id))
          await interior.centerOnNode()
          const [{ x, y }, { width, height }] = await Promise.all([
            interior.getPosition(),
            interior.getSize(),
          ])
          await comfyPage.canvasOps.mouseClickAt({
            x: x + width / 2,
            y: y + height / 2,
          })
          await expect(
            agentPanel.root.getByRole('button', {
              name: `Remove KSampler #${hostId}/${interior.id} reference`,
            }),
          ).toBeVisible()
          await agentPanel.exitNodeSelectionMode()
          await comfyPage.subgraph.exitViaBreadcrumb()
        })
      }

      await test.step('Both instances stay staged as separate chips', async () => {
        await expect(
          agentPanel.root.getByRole('button', {
            name: /^Remove KSampler #\S+ reference$/,
          }),
        ).toHaveCount(2)
      })

      await test.step('Remove only the first instance, then restore it through mentions', async () => {
        await agentPanel.root
          .getByTestId('node-reference-chip')
          .filter({ hasText: `#11/${interiorIds[0]}` })
          .hover()
        await agentPanel.root
          .getByRole('button', {
            name: `Remove KSampler #11/${interiorIds[0]} reference`,
          })
          .click()
        await expect(
          agentPanel.root.getByTestId('node-reference-chip'),
        ).toHaveCount(1)
        await expect(
          agentPanel.root.getByTestId('node-reference-chip'),
        ).toContainText(`12/${interiorIds[0]}`)
        const firstHost = await comfyPage.nodeOps.getNodeRefById('11')
        await firstHost.centerOnNode()
        await comfyPage.subgraph.enterSubgraph(firstHost)
        await agentPanel.composer.press('End')
        await agentPanel.composer.pressSequentially('@')
        await agentPanel.root
          .getByRole('menuitem', { name: enMessages.agent.nodes, exact: true })
          .click()
        await agentPanel.root
          .getByRole('menuitem', { name: 'KSampler', exact: true })
          .click()
        await comfyPage.subgraph.exitViaBreadcrumb()
      })

      await test.step('Send and verify one instance address per copy', async () => {
        await agentPanel.sendButton.click()
        await expect.poll(() => postedMessages.length).toBe(1)
        expect(interiorIds[1]).toBe(interiorIds[0])
        expect(sentTurn(postedMessages).selection?.node_ids).toEqual([
          `12/${interiorIds[0]}`,
          `11/${interiorIds[0]}`,
        ])
      })
    })

    test('keeps a toolbox target and its label through a failed send and retry', async ({
      agentPanel,
      comfyPage,
      postedMessages,
    }) => {
      await comfyPage.workflow.loadWorkflow(
        'subgraphs/shared-definition-two-hosts-promoted-text',
      )
      const host = await comfyPage.nodeOps.getNodeRefById('12')
      await host.centerOnNode()
      await comfyPage.subgraph.enterSubgraph(host)
      const interiors = await comfyPage.nodeOps.getNodeRefsByType(
        'KSampler',
        true,
      )
      expect(interiors).toHaveLength(1)
      const [interior] = interiors
      await interior.centerOnNode()
      await interior.click('title')
      let failedBody: string | undefined
      await comfyPage.page.route(
        '**/api/agent/threads/*/messages',
        async (route) => {
          if (route.request().method() !== 'POST' || failedBody !== undefined)
            return route.fallback()
          failedBody = route.request().postData() ?? ''
          await route.fulfill({
            status: 500,
            body: 'Agent temporarily unavailable',
          })
        },
      )

      await test.step('Ask about the second instance from its toolbox', async () => {
        await comfyPage.page
          .getByTestId('selection-toolbox')
          .getByRole('button', {
            name: enMessages.agent.nodeAsk.button,
            exact: true,
          })
          .click()
        const input = comfyPage.page.getByRole('textbox', {
          name: enMessages.agent.nodeAsk.placeholder,
        })
        await input.fill('Explain this node')
        await input.press('Enter')
        await expect(agentPanel.pendingSendError).toBeVisible()
        await expect(agentPanel.conversation).toContainText(
          `KSampler #12/${interior.id}`,
        )
        expect(JSON.parse(failedBody!)).toMatchObject({
          selection: { node_ids: [`12/${interior.id}`] },
        })
      })

      await test.step('Retry the captured instance without changing its identity', async () => {
        await agentPanel.retryPendingButton.click()
        await expect.poll(() => postedMessages.length).toBe(1)
        expect(sentTurn(postedMessages).selection?.node_ids).toEqual([
          `12/${interior.id}`,
        ])
        await expect(agentPanel.conversation).toContainText(
          `KSampler #12/${interior.id}`,
        )
      })
    })

    test('keeps a different instance as canvas context beside a mentioned target', async ({
      agentPanel,
      comfyPage,
      postedMessages,
    }) => {
      await comfyPage.workflow.loadWorkflow(
        'subgraphs/shared-definition-two-hosts-promoted-text',
      )
      const firstHost = await comfyPage.nodeOps.getNodeRefById('11')
      await firstHost.centerOnNode()
      await comfyPage.subgraph.enterSubgraph(firstHost)
      await agentPanel.open()

      await test.step('Mention the first instance', async () => {
        await agentPanel.composer.fill('@')
        await agentPanel.root
          .getByRole('menuitem', { name: enMessages.agent.nodes, exact: true })
          .click()
        await agentPanel.root
          .getByRole('menuitem', { name: 'KSampler', exact: true })
          .click()
      })

      await comfyPage.subgraph.exitViaBreadcrumb()
      const secondHost = await comfyPage.nodeOps.getNodeRefById('12')
      await secondHost.centerOnNode()
      await comfyPage.subgraph.enterSubgraph(secondHost)
      const interiors = await comfyPage.nodeOps.getNodeRefsByType(
        'KSampler',
        true,
      )
      expect(interiors).toHaveLength(1)
      const [interior] = interiors
      await interior.centerOnNode()
      await interior.click('title')

      await test.step('Send the tagged instance and the independently selected instance', async () => {
        await agentPanel.composer.press('End')
        await agentPanel.composer.pressSequentially('Explain the difference')
        await agentPanel.sendButton.click()
        await expect.poll(() => postedMessages.length).toBe(1)
        expect(sentTurn(postedMessages).selection?.node_ids).toEqual([
          `11/${interior.id}`,
        ])
        expect(JSON.parse(postedMessages[0])).toMatchObject({
          canvas_selection: { node_ids: [`12/${interior.id}`] },
        })
      })
    })
  },
)
