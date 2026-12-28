import { TestIds } from '@e2e/fixtures/selectors'
import { agentTest as test } from '@e2e/tests/agent/agentPanelMocks'
import { expect } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }

test.describe('Linear Agent UX scenarios', { tag: '@cloud' }, () => {
  test('PM-1373 shows fewer cold-start suggestions below the compact panel breakpoint', async ({
    agentPanel,
  }) => {
    const compactCount = 3
    await agentPanel.open()
    const suggestions = agentPanel.suggestedPrompts
    await expect(suggestions.nth(compactCount)).toBeAttached()
    const total = await suggestions.count()
    expect(
      total,
      'Starter prompt count must exceed the compact limit',
    ).toBeGreaterThan(compactCount)

    await test.step('Resize to 459px, just below the breakpoint', async () => {
      await agentPanel.resizeTo(459)
      await expect
        .poll(() => agentPanel.suggestedPromptVisibility())
        .toEqual([
          ...Array.from({ length: compactCount }, () => true),
          ...Array.from({ length: total - compactCount }, () => false),
        ])
    })

    await test.step('Resize to 460px, the expanded breakpoint', async () => {
      await agentPanel.resizeTo(460)
      await expect
        .poll(() => agentPanel.suggestedPromptVisibility())
        .toEqual(Array.from({ length: total }, () => true))
    })
  })

  for (const width of [480, 640]) {
    test(`X-01 / PM-672 keeps controls usable at ${width}px panel width`, async ({
      agentPanel,
      comfyPage,
    }) => {
      const page = comfyPage.page
      await agentPanel.open()
      const panel = page.locator('#agent-panel-root')

      await agentPanel.resizeTo(width, agentPanel.dockedPanel)

      const composer = agentPanel.composer
      const send = panel.getByRole('button', { name: 'Send' })
      await composer.fill('Keep controls usable')

      await expect(composer).toBeInViewport()
      await expect(send).toBeInViewport()
      await expect(send).toBeEnabled()
    })
  }
})

test.describe('Agent panel neighbor layout', { tag: ['@cloud', '@ui'] }, () => {
  for (const { sidebarLocation, propertiesSide, leftMargin, rightMargin } of [
    {
      sidebarLocation: 'left',
      propertiesSide: 'right',
      leftMargin: '8px',
      rightMargin: '0px',
    },
    {
      sidebarLocation: 'right',
      propertiesSide: 'left',
      leftMargin: '0px',
      rightMargin: '8px',
    },
  ]) {
    test.describe(`properties on the ${propertiesSide}`, () => {
      test.use({
        initialSettings: {
          'Comfy.ColorPalette': 'dark',
          'Comfy.Sidebar.Location': sidebarLocation,
          'Comfy.RightSidePanel.IsOpen': false,
        },
      })

      test('keeps a transparent Agent surface beside the canvas regardless of properties visibility', async ({
        comfyPage,
        agentPanel,
      }) => {
        const shell = comfyPage.page.getByTestId('docked-agent-panel-shell')
        const gutter = comfyPage.page.getByTestId('graph-canvas-gutter')
        const properties = comfyPage.page.getByTestId(
          TestIds.propertiesPanel.root,
        )

        await agentPanel.open()
        await expect(properties).toBeHidden()
        await expect(shell).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
        await expect(shell).toHaveCSS('border-left-width', '0px')
        await expect(shell).toHaveCSS('border-right-width', '0px')
        await expect(gutter).toHaveCSS('margin-left', leftMargin)
        await expect(gutter).toHaveCSS('margin-right', rightMargin)

        await comfyPage.actionbar.propertiesButton.click()
        await expect(properties).toBeVisible()
        await expect(shell).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
        await expect(shell).toHaveCSS('border-left-width', '0px')
        await expect(shell).toHaveCSS('border-right-width', '0px')
        await expect(gutter).toHaveCSS('margin-left', leftMargin)
        await expect(gutter).toHaveCSS('margin-right', rightMargin)

        await properties
          .getByRole('button', { name: enMessages.rightSidePanel.togglePanel })
          .click()
        await expect(properties).toBeHidden()
        await expect(shell).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
        await expect(shell).toHaveCSS('border-left-width', '0px')
        await expect(gutter).toHaveCSS('margin-left', leftMargin)
        await expect(gutter).toHaveCSS('margin-right', rightMargin)
      })
    })
  }

  test.describe('sidebar on the right', () => {
    test.use({
      initialSettings: {
        'Comfy.ColorPalette': 'dark',
        'Comfy.Sidebar.Location': 'right',
        'Comfy.NodeLibrary.NewDesign': false,
        'Comfy.RightSidePanel.IsOpen': false,
      },
    })

    test('keeps the transparent Agent surface on the canvas left edge while the sidebar opens on the right', async ({
      comfyPage,
      agentPanel,
    }) => {
      const shell = comfyPage.page.getByTestId('docked-agent-panel-shell')
      const gutter = comfyPage.page.getByTestId('graph-canvas-gutter')

      await agentPanel.open()
      await expect(shell).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
      await expect(shell).toHaveCSS('border-left-width', '0px')
      await expect(shell).toHaveCSS('border-right-width', '0px')
      await expect(gutter).toHaveCSS('margin-left', '0px')
      await expect(gutter).toHaveCSS('margin-right', '8px')

      await comfyPage.menu.nodeLibraryTab.open()
      await expect(shell).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
      await expect(shell).toHaveCSS('border-left-width', '0px')
      await expect(shell).toHaveCSS('border-right-width', '0px')
      await expect(gutter).toHaveCSS('margin-left', '0px')
      await expect(gutter).toHaveCSS('margin-right', '8px')

      await comfyPage.menu.nodeLibraryTab.close()
      await expect(shell).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
      await expect(shell).toHaveCSS('border-left-width', '0px')
      await expect(gutter).toHaveCSS('margin-left', '0px')
      await expect(gutter).toHaveCSS('margin-right', '8px')
    })
  })
})
