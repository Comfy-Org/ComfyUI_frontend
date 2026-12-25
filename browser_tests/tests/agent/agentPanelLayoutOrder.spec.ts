import {
  agentTest as test,
  bootAgentApp,
  loadIntoBootWorkflow,
} from '@e2e/fixtures/agentPanelFixture'
import { ComfyActionbar } from '@e2e/fixtures/components/Actionbar'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { missingExampleNodeWorkflow } from '@e2e/fixtures/data/missingExampleNodeWorkflow'
import { TestIds } from '@e2e/fixtures/selectors'
import {
  AGENT_LAYOUT_SIDE_CASES,
  assertActionBarControlsUnclipped,
  collectTabRegionTransitions,
  requireBox,
  tabStartControl,
} from '@e2e/fixtures/utils/agentPanelLayout'
import { expect } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }

test.describe(
  'Agent and properties panel ordering',
  { tag: ['@cloud', '@agent', '@ui'] },
  () => {
    for (const {
      sidebarLocation,
      regionOrder,
      dragTargetX,
    } of AGENT_LAYOUT_SIDE_CASES) {
      test(`places properties on the outer edge and agent beside the canvas when sidebar is on the ${sidebarLocation}`, async ({
        page,
      }) => {
        await page.setViewportSize({ width: 1440, height: 900 })
        await bootAgentApp(page, true, {
          settings: {
            'Comfy.ColorPalette': 'dark',
            'Comfy.Sidebar.Location': sidebarLocation,
            'Comfy.NodeLibrary.NewDesign': false,
            'Comfy.RightSidePanel.IsOpen': true,
          },
        })

        const agentPanel = new AgentPanel(page)
        const actionbar = new ComfyActionbar(page)
        const properties = page.getByTestId(TestIds.propertiesPanel.root)
        const canvas = page.locator('#graph-canvas-panel')
        const sidebarTab = page.getByTestId(
          TestIds.sidebar.tabButton('node-library'),
        )
        const sidebarPanel = page.locator('.side-bar-panel')

        await expect(properties).toBeVisible()
        await agentPanel.open()
        await agentPanel.close()
        const actionBarBeforeAgent = await requireBox(actionbar.card)

        await agentPanel.open()

        await test.step('keeps the Run action bar on the canvas side of the agent', async () => {
          await expect(async () => {
            const [agentBox, actionBarWithAgent] = await Promise.all([
              requireBox(agentPanel.dockedPanel),
              requireBox(actionbar.card),
            ])
            if (sidebarLocation === 'left') {
              expect(
                actionBarWithAgent.x + actionBarWithAgent.width,
              ).toBeLessThanOrEqual(agentBox.x + 1)
              expect(actionBarWithAgent.x).toBeLessThan(actionBarBeforeAgent.x)
              await expect(agentPanel.resizeHandle).toHaveAttribute(
                'data-handle-side',
                'left',
              )
            } else {
              expect(actionBarWithAgent.x).toBeGreaterThanOrEqual(
                agentBox.x + agentBox.width - 1,
              )
              await expect(agentPanel.resizeHandle).toHaveAttribute(
                'data-handle-side',
                'right',
              )
            }
          }).toPass({ timeout: 5_000 })
        })

        await test.step('orders sidebar, canvas, agent, and properties with properties on the outer edge', async () => {
          await sidebarTab.click()
          await expect(sidebarPanel).toBeVisible()

          await expect(async () => {
            const [toolbarBox, sidebarBox, canvasBox, agentBox, propertiesBox] =
              await Promise.all([
                requireBox(page.locator('.side-toolbar-container')),
                requireBox(sidebarPanel),
                requireBox(canvas),
                requireBox(agentPanel.dockedPanel),
                requireBox(properties),
              ])

            if (sidebarLocation === 'left') {
              expect(toolbarBox.x + toolbarBox.width).toBeLessThanOrEqual(
                sidebarBox.x + 1,
              )
              expect(sidebarBox.x + sidebarBox.width).toBeLessThanOrEqual(
                canvasBox.x + 1,
              )
              expect(canvasBox.x + canvasBox.width).toBeLessThanOrEqual(
                agentBox.x + 1,
              )
              expect(agentBox.x + agentBox.width).toBeLessThanOrEqual(
                propertiesBox.x + 1,
              )
            } else {
              expect(propertiesBox.x + propertiesBox.width).toBeLessThanOrEqual(
                agentBox.x + 1,
              )
              expect(agentBox.x + agentBox.width).toBeLessThanOrEqual(
                canvasBox.x + 1,
              )
              expect(canvasBox.x + canvasBox.width).toBeLessThanOrEqual(
                sidebarBox.x + 1,
              )
              expect(sidebarBox.x + sidebarBox.width).toBeLessThanOrEqual(
                toolbarBox.x + 1,
              )
            }
          }).toPass({ timeout: 5_000 })
        })

        await test.step('moves keyboard Tab focus through properties, agent, and workspace in visual order', async () => {
          const startControl = tabStartControl(
            sidebarLocation,
            properties,
            actionbar.card,
          )

          await startControl.focus()
          await expect(startControl).toBeFocused()

          const transitions = await collectTabRegionTransitions(
            page,
            regionOrder.length,
          )

          expect(transitions).toEqual(regionOrder)
        })

        await test.step('keeps properties and resize handle accessible when dragging agent wide with both side panels open', async () => {
          const initialAgentBox = await requireBox(agentPanel.dockedPanel)
          const handleBox = await requireBox(agentPanel.resizeHandle)
          const startX = handleBox.x + handleBox.width / 2
          const centerY = handleBox.y + handleBox.height / 2
          const targetX = dragTargetX

          await page.mouse.move(startX, centerY)
          await page.mouse.down()
          await page.mouse.move(targetX, centerY, { steps: 10 })
          await page.mouse.up()

          await expect
            .poll(
              async () =>
                (await agentPanel.dockedPanel.boundingBox())?.width ?? 0,
            )
            .toBeGreaterThan(initialAgentBox.width)

          const assertDockedBesideProperties = async () => {
            await expect(async () => {
              await expect(agentPanel.dockedPanel).not.toHaveCSS(
                'position',
                'fixed',
              )
              await expect(agentPanel.resizeHandle).toBeVisible()
              const [canvasBox, agentBox, propertiesBox] = await Promise.all([
                requireBox(canvas),
                requireBox(agentPanel.dockedPanel),
                requireBox(properties),
              ])
              expect(canvasBox.width).toBeGreaterThanOrEqual(140)
              expect(propertiesBox.width).toBeGreaterThanOrEqual(239)
              if (sidebarLocation === 'left') {
                expect(agentBox.x + agentBox.width).toBeLessThanOrEqual(
                  propertiesBox.x + 1,
                )
              } else {
                expect(
                  propertiesBox.x + propertiesBox.width,
                ).toBeLessThanOrEqual(agentBox.x + 1)
              }
            }).toPass({ timeout: 5_000 })
          }

          await assertDockedBesideProperties()

          await agentPanel.close()
          await agentPanel.open()

          await assertDockedBesideProperties()

          await agentPanel.resizeTo(440, agentPanel.dockedPanel)
        })

        await test.step('keeps maximized agent docked in the remaining space and action bar controls unclipped when both sidebar and properties are open', async () => {
          await agentPanel.dockedPanel
            .getByRole('button', { name: enMessages.agent.maximize })
            .click()

          await expect(async () => {
            await expect(agentPanel.dockedPanel).not.toHaveCSS(
              'position',
              'fixed',
            )
            await expect(agentPanel.resizeHandle).toBeVisible()

            const [sidebarBox, canvasBox, maxAgentBox, maxPropsBox] =
              await Promise.all([
                requireBox(sidebarPanel),
                requireBox(canvas),
                requireBox(agentPanel.dockedPanel),
                requireBox(properties),
              ])
            expect(maxAgentBox.width).toBe(670)
            expect(sidebarBox.width).toBeGreaterThanOrEqual(311)
            expect(canvasBox.width).toBeGreaterThanOrEqual(140)
            expect(maxPropsBox.width).toBeGreaterThanOrEqual(239)

            if (sidebarLocation === 'left') {
              expect(sidebarBox.x + sidebarBox.width).toBeLessThanOrEqual(
                canvasBox.x + 1,
              )
              expect(canvasBox.x + canvasBox.width).toBeLessThanOrEqual(
                maxAgentBox.x + 1,
              )
              expect(maxAgentBox.x + maxAgentBox.width).toBeLessThanOrEqual(
                maxPropsBox.x + 1,
              )
              await assertActionBarControlsUnclipped(
                actionbar.card,
                sidebarBox.x + sidebarBox.width,
                maxAgentBox.x,
              )
            } else {
              expect(maxPropsBox.x + maxPropsBox.width).toBeLessThanOrEqual(
                maxAgentBox.x + 1,
              )
              expect(maxAgentBox.x + maxAgentBox.width).toBeLessThanOrEqual(
                canvasBox.x + 1,
              )
              expect(canvasBox.x + canvasBox.width).toBeLessThanOrEqual(
                sidebarBox.x + 1,
              )
              await assertActionBarControlsUnclipped(
                actionbar.card,
                maxAgentBox.x + maxAgentBox.width,
                sidebarBox.x,
              )
            }
          }).toPass({ timeout: 5_000 })

          await agentPanel.dockedPanel
            .getByRole('button', { name: enMessages.agent.minimize })
            .click()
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

          await expect(async () => {
            const [maxAgentBox, maxPropsBox] = await Promise.all([
              requireBox(agentPanel.dockedPanel),
              requireBox(properties),
            ])
            expect(maxAgentBox.width).toBe(960)
            expect(maxPropsBox.width).toBeGreaterThanOrEqual(239)

            if (sidebarLocation === 'left') {
              expect(maxAgentBox.x + maxAgentBox.width).toBeLessThanOrEqual(
                maxPropsBox.x + 1,
              )
            } else {
              expect(maxPropsBox.x + maxPropsBox.width).toBeLessThanOrEqual(
                maxAgentBox.x + 1,
              )
            }
          }).toPass({ timeout: 5_000 })
        })

        await test.step('keeps agent on its docked side when properties closes', async () => {
          await agentPanel.dockedPanel
            .getByRole('button', { name: enMessages.agent.minimize })
            .click()
          await properties
            .getByRole('button', {
              name: enMessages.rightSidePanel.togglePanel,
            })
            .click()
          await expect(properties).toBeHidden()

          await expect(async () => {
            const [canvasBox, agentBox] = await Promise.all([
              requireBox(canvas),
              requireBox(agentPanel.dockedPanel),
            ])
            if (sidebarLocation === 'left') {
              expect(canvasBox.x + canvasBox.width).toBeLessThanOrEqual(
                agentBox.x + 1,
              )
            } else {
              expect(agentBox.x + agentBox.width).toBeLessThanOrEqual(
                canvasBox.x + 1,
              )
            }
          }).toPass({ timeout: 5_000 })
        })

        await test.step('keeps bottom panel inside the canvas column beside the agent', async () => {
          await page.evaluate(() =>
            window.app!.extensionManager.command.execute(
              'Workspace.ToggleBottomPanel',
            ),
          )
          const bottomPanel = page.locator('#bottom-panel')
          await expect(async () => {
            const [bottomBox, agentBox] = await Promise.all([
              requireBox(bottomPanel),
              requireBox(agentPanel.dockedPanel),
            ])
            if (sidebarLocation === 'left') {
              expect(bottomBox.x + bottomBox.width).toBeLessThanOrEqual(
                agentBox.x + 1,
              )
            } else {
              expect(bottomBox.x).toBeGreaterThanOrEqual(
                agentBox.x + agentBox.width - 1,
              )
            }
          }).toPass({ timeout: 5_000 })
        })
      })
    }

    test('keeps canvas usable and fits the error card at 1024px', async ({
      page,
    }) => {
      await page.setViewportSize({ width: 1024, height: 768 })
      await bootAgentApp(page, true, {
        settings: {
          'Comfy.ColorPalette': 'dark',
          'Comfy.Sidebar.Location': 'left',
          'Comfy.NodeLibrary.NewDesign': false,
          'Comfy.RightSidePanel.IsOpen': true,
          'Comfy.RightSidePanel.ShowErrorsTab': true,
        },
      })

      const agentPanel = new AgentPanel(page)
      const properties = page.getByTestId(TestIds.propertiesPanel.root)
      await agentPanel.open()
      await expect(properties).toBeVisible()

      await loadIntoBootWorkflow(page, missingExampleNodeWorkflow)
      const errorOverlay = page.getByTestId(TestIds.dialogs.errorOverlay)
      const dismissButton = errorOverlay.getByTestId(
        TestIds.dialogs.errorOverlayDismiss,
      )
      const askAgentButton = errorOverlay.getByTestId('error-overlay-ask-agent')
      await expect(errorOverlay).toBeVisible({ timeout: 10_000 })

      await expect(async () => {
        const [agentBox, propertiesBox, errorBox, dismissBox, askBox] =
          await Promise.all([
            requireBox(agentPanel.dockedPanel),
            requireBox(properties),
            requireBox(errorOverlay),
            requireBox(dismissButton),
            requireBox(askAgentButton),
          ])

        expect(propertiesBox.width).toBeGreaterThanOrEqual(239)
        expect(agentBox.width).toBe(420)
        expect(errorBox.x).toBeGreaterThanOrEqual(56)
        expect(errorBox.x + errorBox.width).toBeLessThanOrEqual(agentBox.x + 1)
        expect(dismissBox.x + dismissBox.width).toBeLessThanOrEqual(
          errorBox.x + errorBox.width + 1,
        )
        expect(askBox.x + askBox.width).toBeLessThanOrEqual(
          errorBox.x + errorBox.width + 1,
        )
      }).toPass({ timeout: 5_000 })

      await test.step('falls back to existing overlay when sidebar also opens at 1024px', async () => {
        await page
          .getByTestId(TestIds.sidebar.tabButton('node-library'))
          .click()
        await expect(page.locator('.side-bar-panel')).toBeVisible()
        await expect(agentPanel.dockedPanel).toHaveCSS('position', 'fixed')
      })
    })

    test('keeps canvas usable, action bar unclipped, and both error actions visible at 1100px with sidebar, properties, and agent open', async ({
      page,
    }) => {
      await page.setViewportSize({ width: 1100, height: 768 })
      await bootAgentApp(page, true, {
        settings: {
          'Comfy.ColorPalette': 'dark',
          'Comfy.Sidebar.Location': 'left',
          'Comfy.NodeLibrary.NewDesign': false,
          'Comfy.RightSidePanel.IsOpen': true,
          'Comfy.RightSidePanel.ShowErrorsTab': true,
        },
      })

      const agentPanel = new AgentPanel(page)
      const actionbar = new ComfyActionbar(page)
      const properties = page.getByTestId(TestIds.propertiesPanel.root)
      const sidebarPanel = page.locator('.side-bar-panel')
      const canvas = page.locator('#graph-canvas-panel')

      await page.getByTestId(TestIds.sidebar.tabButton('node-library')).click()
      await expect(sidebarPanel).toBeVisible()
      await expect(properties).toBeVisible()
      await agentPanel.open()

      await loadIntoBootWorkflow(page, missingExampleNodeWorkflow)
      const errorOverlay = page.getByTestId(TestIds.dialogs.errorOverlay)
      const seeErrorsButton = errorOverlay.getByTestId(
        TestIds.dialogs.errorOverlaySeeErrors,
      )
      const askAgentButton = errorOverlay.getByTestId('error-overlay-ask-agent')
      const dismissButton = errorOverlay.getByTestId(
        TestIds.dialogs.errorOverlayDismiss,
      )
      await expect(errorOverlay).toBeVisible({ timeout: 10_000 })

      await expect(async () => {
        await expect(agentPanel.dockedPanel).not.toHaveCSS('position', 'fixed')

        const [
          sidebarBox,
          canvasBox,
          agentBox,
          propertiesBox,
          errorBox,
          seeErrorsBox,
          askBox,
          dismissBox,
        ] = await Promise.all([
          requireBox(sidebarPanel),
          requireBox(canvas),
          requireBox(agentPanel.dockedPanel),
          requireBox(properties),
          requireBox(errorOverlay),
          requireBox(seeErrorsButton),
          requireBox(askAgentButton),
          requireBox(dismissButton),
        ])

        expect(canvasBox.width).toBeGreaterThanOrEqual(140)
        expect(sidebarBox.x + sidebarBox.width).toBeLessThanOrEqual(
          canvasBox.x + 1,
        )
        expect(canvasBox.x + canvasBox.width).toBeLessThanOrEqual(
          agentBox.x + 1,
        )
        expect(agentBox.x + agentBox.width).toBeLessThanOrEqual(
          propertiesBox.x + 1,
        )

        await assertActionBarControlsUnclipped(
          actionbar.card,
          sidebarBox.x + sidebarBox.width,
          agentBox.x,
        )

        expect(errorBox.x).toBeGreaterThanOrEqual(
          sidebarBox.x + sidebarBox.width - 1,
        )
        expect(errorBox.x + errorBox.width).toBeLessThanOrEqual(agentBox.x + 1)

        for (const actionBox of [seeErrorsBox, askBox, dismissBox]) {
          expect(actionBox.x).toBeGreaterThanOrEqual(errorBox.x - 1)
          expect(actionBox.x + actionBox.width).toBeLessThanOrEqual(
            errorBox.x + errorBox.width + 1,
          )
        }

        await expect(seeErrorsButton).toBeInViewport({ ratio: 1 })
        await expect(askAgentButton).toBeInViewport({ ratio: 1 })
      }).toPass({ timeout: 5_000 })
    })

    for (const { sidebarLocation } of AGENT_LAYOUT_SIDE_CASES) {
      test(`keeps the canvas floor beside a wide agent with only the rail visible when the sidebar is on the ${sidebarLocation}`, async ({
        page,
      }) => {
        await page.setViewportSize({ width: 1440, height: 900 })
        await bootAgentApp(page, true, {
          settings: {
            'Comfy.ColorPalette': 'dark',
            'Comfy.Sidebar.Location': sidebarLocation,
            'Comfy.NodeLibrary.NewDesign': false,
            'Comfy.RightSidePanel.IsOpen': false,
          },
        })

        const agentPanel = new AgentPanel(page)
        const canvas = page.locator('#graph-canvas-panel')
        await agentPanel.open()
        await expect(
          page.getByTestId(TestIds.propertiesPanel.root),
        ).toBeHidden()
        await agentPanel.resizeTo(900, agentPanel.dockedPanel)

        await page.setViewportSize({ width: 1000, height: 900 })

        await expect(async () => {
          await expect(agentPanel.dockedPanel).not.toHaveCSS(
            'position',
            'fixed',
          )
          const [canvasBox, agentBox] = await Promise.all([
            requireBox(canvas),
            requireBox(agentPanel.dockedPanel),
          ])
          expect(canvasBox.width).toBeGreaterThanOrEqual(140)
          expect(agentBox.width).toBeLessThanOrEqual(1000 - 56 - 160 + 1)
        }).toPass({ timeout: 5_000 })

        await page.setViewportSize({ width: 1440, height: 900 })
        await expect(agentPanel.dockedPanel).toHaveCSS('width', '900px')
      })
    }
  },
)
