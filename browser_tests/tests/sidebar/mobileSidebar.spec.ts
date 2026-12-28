import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'
import { expect } from '@playwright/test'

const SIDEBAR_RESIZE_HANDLE =
  '.side-bar-panel + [role="separator"], [role="separator"]:has(+ .side-bar-panel)'

function expectedWorkspaceEdges(
  location: 'left' | 'right',
  toolbar: { x: number; width: number },
  viewportWidth: number,
) {
  if (location === 'left') {
    return { left: toolbar.x + toolbar.width, right: viewportWidth }
  }
  return { left: 0, right: toolbar.x }
}

for (const location of ['left', 'right'] as const) {
  test.describe(`${location} sidebar on mobile`, { tag: ['@mobile'] }, () => {
    test.use({
      initialSettings: { 'Comfy.Sidebar.Location': location },
    })

    test('fills the workspace while keeping the toolbar and topbar visible', async ({
      comfyPage,
    }) => {
      const viewport = comfyPage.page.viewportSize()
      expect(viewport, 'Viewport size is not set').not.toBeNull()
      const tab = comfyPage.menu.workflowsTab
      const topbar = comfyPage.page.getByTestId('topbar-workflow-tabs')
      const toolbar = comfyPage.menu.sideToolbar

      await tab.open()
      await expect(tab.panel).toBeVisible()
      await expect(toolbar).toBeVisible()
      await expect(topbar).toBeVisible()

      const toolbarBox = await toolbar.boundingBox()
      const topbarBox = await topbar.boundingBox()
      expect(toolbarBox, 'Side toolbar has no bounding box').not.toBeNull()
      expect(topbarBox, 'Topbar has no bounding box').not.toBeNull()

      const { left: expectedLeft, right: expectedRight } =
        expectedWorkspaceEdges(location, toolbarBox!, viewport!.width)
      const topbarBottom = topbarBox!.y + topbarBox!.height
      const expectedHeight = viewport!.height - topbarBottom

      await expect
        .poll(async () => {
          const box = await tab.panel.boundingBox()
          if (!box) return null
          return {
            leftAligned: Math.abs(box.x - expectedLeft) <= 1,
            rightAligned: Math.abs(box.x + box.width - expectedRight) <= 1,
            fillsWidth:
              Math.abs(box.width - (expectedRight - expectedLeft)) <= 2,
            topAligned: Math.abs(box.y - topbarBottom) <= 1,
            fillsHeight: Math.abs(box.height - expectedHeight) <= 2,
          }
        })
        .toEqual({
          leftAligned: true,
          rightAligned: true,
          fillsWidth: true,
          topAligned: true,
          fillsHeight: true,
        })

      const resizeHandle = comfyPage.page.locator(SIDEBAR_RESIZE_HANDLE)
      await expect(resizeHandle).toBeHidden()

      await tab.closeButton.click()
      await expect(tab.panel).toBeHidden()
      await expect(toolbar).toBeVisible()
    })
  })
}

test.describe('properties panel on mobile', { tag: ['@mobile'] }, () => {
  test('fills the workspace beside the toolbar and topbar', async ({
    comfyPage,
  }) => {
    const viewport = comfyPage.page.viewportSize()
    expect(viewport, 'Viewport size is not set').not.toBeNull()
    const toolbar = comfyPage.menu.sideToolbar
    const topbar = comfyPage.page.getByTestId('topbar-workflow-tabs')
    await expect(toolbar).toBeVisible()
    await expect(topbar).toBeVisible()
    const toolbarBox = await toolbar.boundingBox()
    const topbarBox = await topbar.boundingBox()
    expect(toolbarBox, 'Side toolbar has no bounding box').not.toBeNull()
    expect(topbarBox, 'Topbar has no bounding box').not.toBeNull()

    await comfyPage.actionbar.propertiesButton.click()

    const propertiesPanel = comfyPage.page.getByTestId('properties-panel')
    await expect(propertiesPanel).toBeVisible()
    const topbarBottom = topbarBox!.y + topbarBox!.height
    const expectedWidth = viewport!.width - toolbarBox!.width
    const expectedHeight = viewport!.height - topbarBottom
    await expect
      .poll(async () => {
        const box = await propertiesPanel.boundingBox()
        if (!box) return null
        return {
          leftAligned: Math.abs(box.x - toolbarBox!.width) <= 1,
          rightAligned: Math.abs(box.x + box.width - viewport!.width) <= 1,
          fillsWidth: Math.abs(box.width - expectedWidth) <= 2,
          topAligned: Math.abs(box.y - topbarBottom) <= 1,
          fillsHeight: Math.abs(box.height - expectedHeight) <= 2,
        }
      })
      .toEqual({
        leftAligned: true,
        rightAligned: true,
        fillsWidth: true,
        topAligned: true,
        fillsHeight: true,
      })

    await propertiesPanel
      .getByRole('button', { name: 'Toggle properties panel' })
      .click()
    await expect(propertiesPanel).toBeHidden()
  })
})

test.describe('workflow selection on mobile', { tag: ['@mobile'] }, () => {
  test.use({
    initialSettings: { 'Comfy.Workflow.WorkflowTabsPosition': 'Sidebar' },
  })

  test.afterEach(async ({ comfyPage }) => {
    await comfyPage.workflow.setupWorkflowsDirectory({})
  })

  test('wraps long workflow labels and closes the sidebar after opening one', async ({
    comfyPage,
  }) => {
    const workflowName = 'mobile-workflow-with-a-long-name-for-wrapping'
    await comfyPage.workflow.setupWorkflowsDirectory({
      [`${workflowName}.json`]: 'default.json',
    })
    const tab = comfyPage.menu.workflowsTab
    await tab.open()
    const item = tab.getPersistedItem(workflowName)
    await expect(item).toBeVisible()
    await expect
      .poll(async () =>
        item.evaluate((element) => {
          const style = getComputedStyle(element)
          const lineHeight = Number.parseFloat(style.lineHeight)
          return {
            lineClamp: style.webkitLineClamp,
            whiteSpace: style.whiteSpace,
            lines: Number.isFinite(lineHeight)
              ? Math.round(element.getBoundingClientRect().height / lineHeight)
              : 0,
          }
        }),
      )
      .toEqual({ lineClamp: '2', whiteSpace: 'normal', lines: 2 })

    await item.click()

    await expect
      .poll(() => comfyPage.workflow.getActiveWorkflowPath())
      .toContain(workflowName)
    await expect(tab.panel).toBeHidden()
    await expect(tab.selectedTabButton).toBeHidden()
  })
})

test.describe('sidebar on desktop', { tag: ['@ui'] }, () => {
  test.use({
    initialSettings: { 'Comfy.Sidebar.Location': 'left' },
  })

  test('keeps the sidebar beside the canvas instead of covering it', async ({
    comfyPage,
  }) => {
    const viewport = comfyPage.page.viewportSize()
    expect(viewport, 'Viewport size is not set').not.toBeNull()
    const tab = comfyPage.menu.workflowsTab

    await tab.open()
    await expect(tab.panel).toBeVisible()
    const box = await tab.panel.boundingBox()
    expect(box, 'Sidebar panel has no bounding box').not.toBeNull()
    expect(box!.width).toBeLessThan(viewport!.width)
    await expect(comfyPage.page.locator(SIDEBAR_RESIZE_HANDLE)).toBeVisible()
  })
})
