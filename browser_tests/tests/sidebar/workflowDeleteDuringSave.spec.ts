import { expect } from '@playwright/test'
import type { Route } from '@playwright/test'

import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'

// Regression for https://github.com/Comfy-Org/ComfyUI_frontend/pull/25564#discussion_r4933069011
const NAME = 'delete-during-save'
const PATH = `workflows/${NAME}.json`
const FILE_SEGMENT = `/api/userdata/workflows%2F${NAME}.json`
const FILE_URL = `**${FILE_SEGMENT}**`
const CLEANUP_ERROR = 'draft index write failed'

test.describe(
  'Deleting a workflow while it is saving',
  { tag: '@workflow' },
  () => {
    test.use({
      initialSettings: {
        'Comfy.Workflow.WorkflowTabsPosition': 'Sidebar',
        'Comfy.Workflow.ConfirmDelete': false,
      },
    })

    test.afterEach(async ({ comfyPage }) => {
      await comfyPage.workflow.setupWorkflowsDirectory({})
    })

    test('does not write the file again when draft cleanup fails after removal', async ({
      comfyPage,
    }) => {
      const { page } = comfyPage
      const { topbar, workflowsTab } = comfyPage.menu
      await workflowsTab.open()
      await topbar.saveWorkflow(NAME)

      let releaseSave!: () => void
      const saveHeld = new Promise<void>((resolve) => (releaseSave = resolve))
      let saveStarted!: () => void
      const saveSeen = new Promise<void>((resolve) => (saveStarted = resolve))
      let releaseDelete!: () => void
      const deleteHeld = new Promise<void>(
        (resolve) => (releaseDelete = resolve),
      )
      let deleteStarted!: () => void
      const deleteSeen = new Promise<void>(
        (resolve) => (deleteStarted = resolve),
      )
      let holdingSave = true
      await page.route(FILE_URL, async (route: Route) => {
        const method = route.request().method()
        if (method === 'DELETE') {
          deleteStarted()
          await deleteHeld
        } else if (method === 'POST' && holdingSave) {
          holdingSave = false
          const response = await route.fetch()
          saveStarted()
          await saveHeld
          await route.fulfill({ response })
          return
        }
        await route.fallback()
      })

      await comfyPage.canvas.click({ position: { x: 400, y: 400 } })
      await page.keyboard.press('ControlOrMeta+a')
      await page.keyboard.press('Delete')
      await page.keyboard.press('ControlOrMeta+s')
      await saveSeen
      await page.keyboard.press('ControlOrMeta+s')

      await workflowsTab.getOpenedItem(NAME).click({ button: 'right' })
      await comfyPage.contextMenu.clickMenuItem('Delete')
      await deleteSeen
      await page.evaluate(
        ({ path, message }) => {
          const indexKey = Object.keys(localStorage).find((key) =>
            key.startsWith('Comfy.Workflow.DraftIndex'),
          )
          if (!indexKey) throw new Error('no draft index')
          const index = JSON.parse(localStorage.getItem(indexKey)!)
          index.entries['other-tab'] = {
            name: path.split('/').pop(),
            isTemporary: false,
            updatedAt: Date.now(),
            path,
          }
          index.order.push('other-tab')
          localStorage.setItem(indexKey, JSON.stringify(index))
          const setItem = Storage.prototype.setItem
          Storage.prototype.setItem = function (key: string, value: string) {
            if (key !== indexKey) return setItem.call(this, key, value)
            Storage.prototype.setItem = setItem
            throw new Error(message)
          }
        },
        { path: PATH, message: CLEANUP_ERROR },
      )
      const saveFinished = page.waitForResponse(
        (response) =>
          response.request().method() === 'POST' &&
          response.url().includes(FILE_SEGMENT),
      )
      releaseDelete()
      await expect(
        page.getByTestId('toast').getByText(CLEANUP_ERROR),
      ).toHaveCount(1)

      const reachedRemovedFile = page
        .waitForRequest((request) => request.url().includes(FILE_SEGMENT), {
          timeout: 3000,
        })
        .then(
          (request) => request.method(),
          () => null,
        )
      releaseSave()
      await saveFinished

      expect(await reachedRemovedFile).toBeNull()
      const stored = await comfyPage.request.get(
        `${comfyPage.apiUrl}/api/userdata/${encodeURIComponent(PATH)}`,
        { headers: { 'Comfy-User': comfyPage.id } },
      )
      expect(stored.status()).toBe(404)
      await expect(page.getByTestId('toast')).toHaveCount(1)
    })
  },
)
