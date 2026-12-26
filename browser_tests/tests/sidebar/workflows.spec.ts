import type { UserDataFullInfo } from '@comfyorg/api-client/types'
import defaultWorkflow from '@e2e/assets/default.json' with { type: 'json' }
import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'
import { openErrorsTab } from '@e2e/fixtures/helpers/ErrorsTabHelper'
import { TestIds } from '@e2e/fixtures/selectors'
import { expect } from '@playwright/test'
import type { Route } from '@playwright/test'

test.describe('Workflows sidebar', () => {
  test.use({
    initialSettings: { 'Comfy.Workflow.WorkflowTabsPosition': 'Sidebar' },
  })

  test.beforeEach(async ({ comfyPage }) => {
    // Open the sidebar
    const tab = comfyPage.menu.workflowsTab
    await tab.open()
  })

  test.afterEach(async ({ comfyPage }) => {
    await comfyPage.workflow.setupWorkflowsDirectory({})
  })

  test('draws each section divider as a single 1px line', async ({
    comfyPage,
  }) => {
    const separators = comfyPage.menu.workflowsTab.root.getByRole('separator')
    await expect(separators).toHaveCount(2)

    const borderWidths = await Promise.all(
      (await separators.all()).map((separator) =>
        separator.evaluate((element) => {
          const style = getComputedStyle(element)
          return [
            style.borderTopWidth,
            style.borderRightWidth,
            style.borderBottomWidth,
            style.borderLeftWidth,
          ]
        }),
      ),
    )

    const singleTopLine = ['1px', '0px', '0px', '0px']
    expect(borderWidths).toEqual([singleTopLine, singleTopLine])
  })

  test('Can create new blank workflow', async ({ comfyPage }) => {
    const tab = comfyPage.menu.workflowsTab
    await expect
      .poll(() => tab.getOpenedWorkflowNames())
      .toEqual(['*Unsaved Workflow'])

    await comfyPage.command.executeCommand('Comfy.NewBlankWorkflow')
    await expect
      .poll(() => tab.getOpenedWorkflowNames())
      .toEqual(['*Unsaved Workflow', '*Unsaved Workflow (2)'])
  })

  test('Can show top level saved workflows', async ({ comfyPage }) => {
    await comfyPage.workflow.setupWorkflowsDirectory({
      'workflow1.json': 'default.json',
      'workflow2.json': 'default.json',
    })

    const tab = comfyPage.menu.workflowsTab
    await tab.open()
    await expect
      .poll(() => tab.getTopLevelSavedWorkflowNames())
      .toEqual(expect.arrayContaining(['workflow1', 'workflow2']))
  })

  test(
    'Shows loading state while refreshing workflows',
    { tag: '@smoke' },
    async ({ comfyPage }) => {
      const tab = comfyPage.menu.workflowsTab
      const workflowsSyncRoute = /\/api\/userdata\?[^#]*\bdir=workflows\b/
      const emptyWorkflowList: UserDataFullInfo[] = []

      let releaseSync!: () => void
      const syncBlocked = new Promise<void>((resolve) => {
        releaseSync = resolve
      })
      const syncFulfillments: Promise<void>[] = []

      const holdSyncResponse = async (route: Route) => {
        if (route.request().method() !== 'GET') {
          await route.fallback()
          return
        }

        const syncFulfilled = syncBlocked.then(() =>
          route.fulfill({ json: emptyWorkflowList }),
        )
        syncFulfillments.push(syncFulfilled)
        await syncFulfilled
      }

      await comfyPage.page.route(workflowsSyncRoute, holdSyncResponse)

      try {
        const syncRequest = comfyPage.page.waitForRequest((request) =>
          workflowsSyncRoute.test(request.url()),
        )

        await tab.refreshButton.click()
        await syncRequest

        await expect(tab.refreshButton).toBeDisabled()
        await expect(tab.refreshButton).toHaveAttribute('aria-busy', 'true')
      } finally {
        releaseSync()
        await Promise.all(syncFulfillments)
        await comfyPage.page.unroute(workflowsSyncRoute, holdSyncResponse)
      }

      await expect(tab.refreshButton).toBeEnabled()
      await expect(tab.refreshButton).toHaveAttribute('aria-busy', 'false')
    },
  )

  test('Can duplicate workflow', async ({ comfyPage }) => {
    const tab = comfyPage.menu.workflowsTab
    await comfyPage.menu.topbar.saveWorkflow('workflow1')

    await expect
      .poll(() => tab.getTopLevelSavedWorkflowNames())
      .toEqual(expect.arrayContaining(['workflow1']))

    await comfyPage.command.executeCommand('Comfy.DuplicateWorkflow')
    await expect
      .poll(() => tab.getOpenedWorkflowNames())
      .toEqual(['workflow1', '*workflow1 (Copy)'])

    await comfyPage.command.executeCommand('Comfy.DuplicateWorkflow')
    await expect
      .poll(() => tab.getOpenedWorkflowNames())
      .toEqual(['workflow1', '*workflow1 (Copy)', '*workflow1 (Copy) (2)'])

    await comfyPage.command.executeCommand('Comfy.DuplicateWorkflow')
    await expect
      .poll(() => tab.getOpenedWorkflowNames())
      .toEqual([
        'workflow1',
        '*workflow1 (Copy)',
        '*workflow1 (Copy) (2)',
        '*workflow1 (Copy) (3)',
      ])
  })

  test('Can open workflow after insert', async ({ comfyPage }) => {
    await comfyPage.workflow.setupWorkflowsDirectory({
      'workflow1.json': 'nodes/single_ksampler.json',
    })

    const tab = comfyPage.menu.workflowsTab
    await tab.open()
    await comfyPage.command.executeCommand('Comfy.LoadDefaultWorkflow')
    const originalNodeCount = await comfyPage.nodeOps.getNodeCount()

    await tab.insertWorkflow(tab.getPersistedItem('workflow1'))
    await expect
      .poll(() => comfyPage.nodeOps.getNodeCount())
      .toEqual(originalNodeCount + 1)

    await tab.getPersistedItem('workflow1').click()
    await expect.poll(() => comfyPage.nodeOps.getNodeCount()).toEqual(1)
  })

  test('Can open and save an API-format workflow without writing an empty graph', async ({
    comfyPage,
  }) => {
    await comfyPage.workflow.setupWorkflowsDirectory({
      'api-format.json': 'api_format_workflow.json',
    })

    const tab = comfyPage.menu.workflowsTab
    await tab.open()
    await tab.getPersistedItem('api-format').click()
    await comfyPage.workflow.waitForWorkflowIdle()

    await expect.poll(() => comfyPage.nodeOps.getNodeCount()).toEqual(1)
    await expect
      .poll(() =>
        comfyPage.page.evaluate(() => window.app!.graph.nodes[0]?.type),
      )
      .toEqual('EmptyLatentImage')
    await expect(
      comfyPage.page.getByText(
        'Loading aborted due to error reloading workflow',
      ),
    ).toHaveCount(0)

    const saveRequest = comfyPage.page.waitForRequest(
      (request) =>
        request.method() === 'POST' &&
        decodeURIComponent(new URL(request.url()).pathname).endsWith(
          '/api/userdata/workflows/api-format.json',
        ),
    )
    await comfyPage.menu.topbar.saveWorkflow('api-format')
    const saved = (await saveRequest).postDataJSON()

    expect(saved).toMatchObject({
      nodes: [{ type: 'EmptyLatentImage' }],
    })
  })

  test('Can rename nested workflow from opened workflow item', async ({
    comfyPage,
  }) => {
    await comfyPage.workflow.setupWorkflowsDirectory({
      foo: {
        'bar.json': 'default.json',
      },
    })

    const tab = comfyPage.menu.workflowsTab
    await tab.open()
    // Switch to the parent folder
    await tab.getPersistedItem('foo').click()
    // Switch to the nested workflow
    await tab.getPersistedItem('bar').click()

    const openedWorkflow = tab.getOpenedItem('foo/bar')
    await tab.renameWorkflow(openedWorkflow, 'foo/baz')
    await expect
      .poll(() => tab.getOpenedWorkflowNames())
      .toEqual(['*Unsaved Workflow', 'foo/baz'])
  })

  test('Can save workflow as', async ({ comfyPage }) => {
    await comfyPage.command.executeCommand('Comfy.NewBlankWorkflow')
    await comfyPage.menu.topbar.saveWorkflowAs('workflow3')
    await expect
      .poll(() => comfyPage.menu.workflowsTab.getOpenedWorkflowNames())
      .toEqual(['*Unsaved Workflow', 'workflow3'])

    await comfyPage.menu.topbar.saveWorkflowAs('workflow4')
    await expect
      .poll(() => comfyPage.menu.workflowsTab.getOpenedWorkflowNames())
      .toEqual(['*Unsaved Workflow', 'workflow3', 'workflow4'])
  })

  test('Exported workflow does not contain localized slot names', async ({
    comfyPage,
  }) => {
    await comfyPage.workflow.loadWorkflow('default')
    await expect
      .poll(async () => {
        const exportedWorkflow = await comfyPage.workflow.getExportedWorkflow({
          api: false,
        })
        for (const node of exportedWorkflow.nodes) {
          for (const slot of node.inputs ?? []) {
            if (slot.localized_name !== undefined)
              return `input localized_name found: ${slot.localized_name}`
            if (slot.label !== undefined)
              return `input label found: ${slot.label}`
          }
          for (const slot of node.outputs ?? []) {
            if (slot.localized_name !== undefined)
              return `output localized_name found: ${slot.localized_name}`
            if (slot.label !== undefined)
              return `output label found: ${slot.label}`
          }
        }
        return 'ok'
      })
      .toBe('ok')
  })

  test('Can export same workflow with different locales', async ({
    comfyPage,
  }) => {
    await comfyPage.workflow.loadWorkflow('default')

    // Setup download listener before triggering the export
    const downloadPromise = comfyPage.page.waitForEvent('download')
    await comfyPage.menu.topbar.exportWorkflow('exported_default.json')

    // Wait for the download and get the file content
    const download = await downloadPromise
    expect(download.suggestedFilename()).toBe('exported_default.json')

    // Get the exported workflow content
    await expect
      .poll(() => comfyPage.workflow.getExportedWorkflow({ api: false }))
      .toBeDefined()
    const downloadedContent = await comfyPage.workflow.getExportedWorkflow({
      api: false,
    })

    await comfyPage.settings.setSetting('Comfy.Locale', 'zh')
    await expect(
      comfyPage.page.getByRole('button', { name: '运行', exact: true }),
    ).toBeVisible()

    // Compare the exported workflow with the original
    delete downloadedContent.id
    await expect
      .poll(async () => {
        const downloadedContentZh =
          await comfyPage.workflow.getExportedWorkflow({ api: false })
        delete downloadedContentZh.id
        return downloadedContentZh
      })
      .toEqual(downloadedContent)
  })

  test('Can save workflow as with same name', async ({ comfyPage }) => {
    await comfyPage.menu.topbar.saveWorkflow('workflow5')
    await expect
      .poll(() => comfyPage.menu.workflowsTab.getOpenedWorkflowNames())
      .toEqual(['workflow5'])

    await comfyPage.menu.topbar.saveWorkflowAs('workflow5')
    await comfyPage.confirmDialog.click('overwrite')
    await expect
      .poll(() => comfyPage.menu.workflowsTab.getOpenedWorkflowNames())
      .toEqual(['workflow5'])
  })

  test('Can save temporary workflow with unmodified name', async ({
    comfyPage,
  }) => {
    await expect
      .poll(() => comfyPage.workflow.isCurrentWorkflowModified())
      .toBe(false)

    await comfyPage.menu.topbar.saveWorkflow('Unsaved Workflow')
    // Should not trigger the overwrite dialog
    await expect
      .poll(() =>
        comfyPage.page.locator('.comfy-modal-content:visible').count(),
      )
      .toBe(0)

    await expect
      .poll(() => comfyPage.workflow.isCurrentWorkflowModified())
      .toBe(false)
  })

  test('Can overwrite other workflows with save as', async ({ comfyPage }) => {
    const topbar = comfyPage.menu.topbar
    await topbar.saveWorkflow('workflow1')
    await topbar.saveWorkflowAs('workflow2')
    await comfyPage.nextFrame()
    await expect
      .poll(() => comfyPage.menu.workflowsTab.getOpenedWorkflowNames())
      .toEqual(['workflow1', 'workflow2'])
    await expect
      .poll(() => comfyPage.menu.workflowsTab.getActiveWorkflowName())
      .toEqual('workflow2')

    await topbar.saveWorkflowAs('workflow1')
    await comfyPage.confirmDialog.click('overwrite')
    // The old workflow1 should be deleted and the new one should be saved.
    await expect
      .poll(() => comfyPage.menu.workflowsTab.getOpenedWorkflowNames())
      .toEqual(['workflow2', 'workflow1'])
    await expect
      .poll(() => comfyPage.menu.workflowsTab.getActiveWorkflowName())
      .toEqual('workflow1')
  })

  test('Restores missing nodes errors silently when switching back to workflow', async ({
    comfyPage,
  }) => {
    await comfyPage.settings.setSetting(
      'Comfy.RightSidePanel.ShowErrorsTab',
      true,
    )
    await comfyPage.workflow.loadWorkflow('missing/missing_nodes')

    const errorOverlay = comfyPage.page.getByTestId(
      TestIds.dialogs.errorOverlay,
    )
    await expect(errorOverlay).toBeVisible()

    // Dismiss the error overlay
    await errorOverlay.getByTestId(TestIds.dialogs.errorOverlayDismiss).click()
    await expect(errorOverlay).toBeHidden()

    // Load blank workflow
    await comfyPage.menu.workflowsTab.open()
    await comfyPage.command.executeCommand('Comfy.NewBlankWorkflow')

    // Switch back to the missing_nodes workflow — overlay should NOT
    // reappear (silent restore), but errors tab should have content
    await comfyPage.menu.workflowsTab.switchToWorkflow('missing_nodes')

    await expect(errorOverlay).toBeHidden()

    // Errors tab should still show missing nodes after silent restore
    await openErrorsTab(comfyPage)
    await expect(
      comfyPage.page.getByTestId(TestIds.dialogs.missingNodePacksGroup),
    ).toBeVisible()
  })

  test('Can close saved-workflows from the open workflows section', async ({
    comfyPage,
  }) => {
    await comfyPage.menu.topbar.saveWorkflow(
      `tempWorkflow-${test.info().title}`,
    )
    const closeButton = comfyPage.page.locator(
      '.comfyui-workflows-open .close-workflow-button',
    )
    await closeButton.click()
    await expect
      .poll(() => comfyPage.menu.workflowsTab.getOpenedWorkflowNames())
      .toEqual(['*Unsaved Workflow'])
  })

  test('Can close saved workflow with command', async ({ comfyPage }) => {
    const tab = comfyPage.menu.workflowsTab
    await comfyPage.menu.topbar.saveWorkflow('workflow1')
    await comfyPage.command.executeCommand('Workspace.CloseWorkflow')
    await expect
      .poll(() => tab.getOpenedWorkflowNames())
      .toEqual(['*Unsaved Workflow'])
  })

  test('Can delete workflows (confirm disabled)', async ({ comfyPage }) => {
    await comfyPage.settings.setSetting('Comfy.Workflow.ConfirmDelete', false)

    const { topbar, workflowsTab } = comfyPage.menu

    const filename = 'workflow18'
    await topbar.saveWorkflow(filename)
    await expect
      .poll(() => workflowsTab.getOpenedWorkflowNames())
      .toEqual([filename])

    await workflowsTab.getOpenedItem(filename).click({ button: 'right' })
    await comfyPage.nextFrame()
    await comfyPage.contextMenu.clickMenuItem('Delete')
    await expect(workflowsTab.getOpenedItem(filename)).toBeHidden()
    await expect
      .poll(() => workflowsTab.getOpenedWorkflowNames())
      .toEqual(['*Unsaved Workflow'])
  })

  test('Can delete workflows', async ({ comfyPage }) => {
    const { topbar, workflowsTab } = comfyPage.menu

    const filename = 'workflow18'
    await topbar.saveWorkflow(filename)
    await expect
      .poll(() => workflowsTab.getOpenedWorkflowNames())
      .toEqual([filename])

    await workflowsTab.getOpenedItem(filename).click({ button: 'right' })
    await comfyPage.contextMenu.clickMenuItem('Delete')
    await comfyPage.nextFrame()

    await comfyPage.confirmDialog.click('delete')

    await expect(workflowsTab.getOpenedItem(filename)).toBeHidden()
    await expect
      .poll(() => workflowsTab.getOpenedWorkflowNames())
      .toEqual(['*Unsaved Workflow'])
  })

  test('Can duplicate workflow from context menu', async ({ comfyPage }) => {
    await comfyPage.workflow.setupWorkflowsDirectory({
      'workflow1.json': 'default.json',
    })

    const { workflowsTab } = comfyPage.menu
    await workflowsTab.open()

    await workflowsTab.getPersistedItem('workflow1').click({ button: 'right' })
    await comfyPage.contextMenu.clickMenuItem('Duplicate')
    await expect
      .poll(() => workflowsTab.getOpenedWorkflowNames())
      .toEqual(['*Unsaved Workflow', '*workflow1 (Copy)'])
  })

  test(
    'suppresses the native context menu on a saved workflow',
    { tag: '@ui' },
    async ({ comfyPage }) => {
      await comfyPage.workflow.setupWorkflowsDirectory({
        'workflow1.json': 'default.json',
      })
      const tab = comfyPage.menu.workflowsTab
      await tab.open()

      const event = await comfyPage.contextMenu.dispatchFor(
        tab.getPersistedItem('workflow1'),
      )

      expect(event.defaultPrevented).toBe(true)
      await comfyPage.contextMenu.clickMenuItemExact('Duplicate')
      await expect
        .poll(() => tab.getOpenedWorkflowNames())
        .toEqual(['*Unsaved Workflow', '*workflow1 (Copy)'])
    },
  )

  test('Can drop workflow from workflows sidebar', async ({ comfyPage }) => {
    await comfyPage.workflow.setupWorkflowsDirectory({
      'workflow1.json': 'default.json',
    })

    await comfyPage.menu.workflowsTab.open()

    // Wait for workflow to appear in Browse section after sync
    const workflowItem =
      comfyPage.menu.workflowsTab.getPersistedItem('workflow1')
    await expect(workflowItem).toBeVisible()

    const nodeCount = await comfyPage.nodeOps.getGraphNodesCount()

    // Get the bounding box of the canvas element
    const canvasBoundingBox = (await comfyPage.page
      .locator('#graph-canvas')
      .boundingBox())!

    // Calculate the center position of the canvas
    const targetPosition = {
      x: canvasBoundingBox.x + canvasBoundingBox.width / 2,
      y: canvasBoundingBox.y + canvasBoundingBox.height / 2,
    }

    await comfyPage.page.dragAndDrop(
      '.comfyui-workflows-browse .node-label:has-text("workflow1")',
      '#graph-canvas',
      { targetPosition },
    )

    // Wait for nodes to be inserted after drag-drop with retryable assertion
    await comfyPage.expectNodeCount(nodeCount + defaultWorkflow.nodes.length)
  })

  test('places Delete last after a separator in the row menu', async ({
    comfyPage,
  }) => {
    const { topbar, workflowsTab } = comfyPage.menu
    const filename = 'workflow-menu-order'
    await topbar.saveWorkflow(filename)
    await expect(workflowsTab.getPersistedItem(filename)).toBeVisible()

    await workflowsTab.getPersistedItem(filename).click({ button: 'right' })
    const menu = comfyPage.contextMenu.ariaMenu
    await expect(menu).toBeVisible()

    const entries = await menu
      .getByRole('menuitem')
      .or(menu.getByRole('separator'))
      .evaluateAll((elements) =>
        elements.map((el) =>
          el.getAttribute('role') === 'separator'
            ? '---'
            : el.textContent.trim(),
        ),
      )

    expect(entries.at(-2)).toBe('---')
    expect(entries.at(-1)).toBe('Delete')
    expect(entries.slice(0, -2)).not.toContain('Delete')
  })
})
