import { expect } from '@playwright/test'
import type { Locator } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }
import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'

import {
  agentTest as test,
  bootAgentApp,
  loadIntoBootWorkflow
} from '@e2e/fixtures/agentPanelFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { TestIds } from '@e2e/fixtures/selectors'

const MISSING_NODE_WORKFLOW: ComfyWorkflowJSON = {
  last_node_id: 2,
  last_link_id: 0,
  nodes: [
    {
      id: 1,
      type: 'MissingExampleNode',
      pos: [120, 180],
      size: [260, 140],
      flags: {},
      order: 0,
      mode: 0,
      inputs: [],
      outputs: [],
      properties: {},
      widgets_values: []
    }
  ],
  links: [],
  version: 0.4
}

async function requireBox(locator: Locator) {
  await expect(locator).toBeVisible()
  const box = await locator.boundingBox()
  expect(box).not.toBeNull()
  return box!
}

test.describe(
  'Agent and properties panel ordering',
  { tag: ['@cloud', '@agent', '@ui'] },
  () => {
    for (const sidebarLocation of ['left', 'right'] as const) {
      test(`places properties on the outer edge and agent beside the canvas when sidebar is on the ${sidebarLocation}`, async ({
        page
      }) => {
        await page.setViewportSize({ width: 1440, height: 900 })
        await bootAgentApp(page, true, {
          settings: {
            'Comfy.ColorPalette': 'dark',
            'Comfy.Sidebar.Location': sidebarLocation,
            'Comfy.NodeLibrary.NewDesign': false,
            'Comfy.RightSidePanel.IsOpen': true
          }
        })

        const agentPanel = new AgentPanel(page)
        const properties = page.getByTestId(TestIds.propertiesPanel.root)
        const actionBar = page.getByTestId('action-bar-card')
        const canvas = page.locator('#graph-canvas-panel')
        const sidebarTab = page.getByTestId(
          TestIds.sidebar.tabButton('node-library')
        )
        const sidebarPanel = page.locator('.side-bar-panel')

        await expect(properties).toBeVisible()
        await agentPanel.open()
        await agentPanel.close()
        const actionBarBeforeAgent = await requireBox(actionBar)

        await agentPanel.open()

        await test.step('keeps the Run action bar on the canvas side of the agent', async () => {
          const [agentBox, actionBarWithAgent] = await Promise.all([
            requireBox(agentPanel.dockedPanel),
            requireBox(actionBar)
          ])
          if (sidebarLocation === 'left') {
            expect(
              actionBarWithAgent.x + actionBarWithAgent.width
            ).toBeLessThanOrEqual(agentBox.x + 1)
            expect(actionBarWithAgent.x).toBeLessThan(actionBarBeforeAgent.x)
            await expect(agentPanel.resizeHandle).toHaveAttribute(
              'data-handle-side',
              'left'
            )
          } else {
            expect(actionBarWithAgent.x).toBeGreaterThanOrEqual(
              agentBox.x + agentBox.width - 1
            )
            await expect(agentPanel.resizeHandle).toHaveAttribute(
              'data-handle-side',
              'right'
            )
          }
        })

        await test.step('orders sidebar, canvas, agent, and properties with properties on the outer edge', async () => {
          await sidebarTab.click()
          await expect(sidebarPanel).toBeVisible()

          const [toolbarBox, sidebarBox, canvasBox, agentBox, propertiesBox] =
            await Promise.all([
              requireBox(page.locator('.side-toolbar-container')),
              requireBox(sidebarPanel),
              requireBox(canvas),
              requireBox(agentPanel.dockedPanel),
              requireBox(properties)
            ])

          if (sidebarLocation === 'left') {
            expect(toolbarBox.x + toolbarBox.width).toBeLessThanOrEqual(
              sidebarBox.x + 1
            )
            expect(sidebarBox.x + sidebarBox.width).toBeLessThanOrEqual(
              canvasBox.x + 1
            )
            expect(canvasBox.x + canvasBox.width).toBeLessThanOrEqual(
              agentBox.x + 1
            )
            expect(agentBox.x + agentBox.width).toBeLessThanOrEqual(
              propertiesBox.x + 1
            )
          } else {
            expect(propertiesBox.x + propertiesBox.width).toBeLessThanOrEqual(
              agentBox.x + 1
            )
            expect(agentBox.x + agentBox.width).toBeLessThanOrEqual(
              canvasBox.x + 1
            )
            expect(canvasBox.x + canvasBox.width).toBeLessThanOrEqual(
              sidebarBox.x + 1
            )
            expect(sidebarBox.x + sidebarBox.width).toBeLessThanOrEqual(
              toolbarBox.x + 1
            )
          }
        })

        await test.step('resizes agent from its canvas-facing edge', async () => {
          await sidebarTab.click()
          await expect(sidebarPanel).toBeHidden()
          await agentPanel.resizeTo(500, agentPanel.dockedPanel)
        })

        await test.step('keeps maximized agent between canvas and properties without overlapping properties', async () => {
          await agentPanel.dockedPanel
            .getByRole('button', { name: enMessages.agent.maximize })
            .click()

          await expect
            .poll(
              async () =>
                (await agentPanel.dockedPanel.boundingBox())?.width ?? 0
            )
            .toBe(960)

          const [maxAgentBox, maxPropsBox] = await Promise.all([
            requireBox(agentPanel.dockedPanel),
            requireBox(properties)
          ])
          expect(maxPropsBox.width).toBeGreaterThanOrEqual(239)

          if (sidebarLocation === 'left') {
            expect(maxAgentBox.x + maxAgentBox.width).toBeLessThanOrEqual(
              maxPropsBox.x + 1
            )
          } else {
            expect(maxPropsBox.x + maxPropsBox.width).toBeLessThanOrEqual(
              maxAgentBox.x + 1
            )
          }
        })

        await test.step('keeps agent on its docked side when properties closes', async () => {
          await agentPanel.dockedPanel
            .getByRole('button', { name: enMessages.agent.minimize })
            .click()
          await properties
            .getByRole('button', {
              name: enMessages.rightSidePanel.togglePanel
            })
            .click()
          await expect(properties).toBeHidden()

          const [canvasBox, agentBox] = await Promise.all([
            requireBox(canvas),
            requireBox(agentPanel.dockedPanel)
          ])
          if (sidebarLocation === 'left') {
            expect(canvasBox.x + canvasBox.width).toBeLessThanOrEqual(
              agentBox.x + 1
            )
          } else {
            expect(agentBox.x + agentBox.width).toBeLessThanOrEqual(
              canvasBox.x + 1
            )
          }
        })

        await test.step('keeps bottom panel inside the canvas column beside the agent', async () => {
          await page.evaluate(() =>
            window.app!.extensionManager.command.execute(
              'Workspace.ToggleBottomPanel'
            )
          )
          const bottomPanel = page.locator('#bottom-panel')
          const [bottomBox, agentBox] = await Promise.all([
            requireBox(bottomPanel),
            requireBox(agentPanel.dockedPanel)
          ])
          if (sidebarLocation === 'left') {
            expect(bottomBox.x + bottomBox.width).toBeLessThanOrEqual(
              agentBox.x + 1
            )
          } else {
            expect(bottomBox.x).toBeGreaterThanOrEqual(
              agentBox.x + agentBox.width - 1
            )
          }
        })
      })
    }

    test('keeps canvas usable and fits the error card at 1024px', async ({
      page
    }) => {
      await page.setViewportSize({ width: 1024, height: 768 })
      await bootAgentApp(page, true, {
        settings: {
          'Comfy.ColorPalette': 'dark',
          'Comfy.Sidebar.Location': 'left',
          'Comfy.NodeLibrary.NewDesign': false,
          'Comfy.RightSidePanel.IsOpen': true,
          'Comfy.RightSidePanel.ShowErrorsTab': true
        }
      })

      const agentPanel = new AgentPanel(page)
      const properties = page.getByTestId(TestIds.propertiesPanel.root)
      await agentPanel.open()
      await expect(properties).toBeVisible()

      await loadIntoBootWorkflow(page, MISSING_NODE_WORKFLOW)
      const errorOverlay = page.getByTestId(TestIds.dialogs.errorOverlay)
      const dismissButton = errorOverlay.getByTestId('error-overlay-dismiss')
      const askAgentButton = errorOverlay.getByTestId('error-overlay-ask-agent')
      await expect(errorOverlay).toBeVisible({ timeout: 10_000 })

      const [agentBox, propertiesBox, errorBox, dismissBox, askBox] =
        await Promise.all([
          requireBox(agentPanel.dockedPanel),
          requireBox(properties),
          requireBox(errorOverlay),
          requireBox(dismissButton),
          requireBox(askAgentButton)
        ])

      expect(propertiesBox.width).toBeGreaterThanOrEqual(239)
      expect(agentBox.width).toBe(420)
      expect(errorBox.x).toBeGreaterThanOrEqual(56)
      expect(errorBox.x + errorBox.width).toBeLessThanOrEqual(agentBox.x + 1)
      expect(dismissBox.x + dismissBox.width).toBeLessThanOrEqual(
        errorBox.x + errorBox.width + 1
      )
      expect(askBox.x + askBox.width).toBeLessThanOrEqual(
        errorBox.x + errorBox.width + 1
      )

      await test.step('falls back to existing overlay when sidebar also opens at 1024px', async () => {
        await page
          .getByTestId(TestIds.sidebar.tabButton('node-library'))
          .click()
        await expect(page.locator('.side-bar-panel')).toBeVisible()
        await expect(agentPanel.dockedPanel).toHaveCSS('position', 'fixed')
      })
    })
  }
)
