import assert from 'node:assert/strict'

import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import {
  comfyExpect as expect,
  comfyPageFixture as test,
} from '@e2e/fixtures/ComfyPage'
import { readPersistedDraftPayloads } from '@e2e/fixtures/utils/draftStorage'
import type { WorkspaceStore } from '@e2e/types/globals'
import type { Page } from '@playwright/test'

import type { DraftEntryMeta } from '@/platform/workflow/persistence/base/draftTypes'
import { isDraftIndexV2 } from '@/platform/workflow/persistence/base/draftTypes'

const WORKFLOW_PATH = 'workflows/default.json'

interface DraftCopy {
  indexKey: string
  draftKey: string
  entry: DraftEntryMeta
  payloadKey: string
  payload: string
}

async function readDraft(page: Page): Promise<DraftCopy | null> {
  const payloads = await readPersistedDraftPayloads(page)
  const storedIndexes = await page.evaluate(() =>
    Object.keys(localStorage)
      .filter(
        (key) =>
          key.startsWith('Comfy.Workflow.DraftIndex.v2:') ||
          key.startsWith('Comfy.Workflow.DraftIndex.v3:'),
      )
      .map((key) => ({
        workspace: key.slice('Comfy.Workflow.DraftIndex.vN:'.length),
        raw: localStorage.getItem(key) ?? '',
      })),
  )
  for (const { workspace, raw } of storedIndexes) {
    const index: unknown = JSON.parse(raw)
    if (!isDraftIndexV2(index)) continue
    for (const [draftKey, entry] of Object.entries(index.entries)) {
      if (entry.path !== WORKFLOW_PATH) continue
      const stored = payloads.find(
        ({ id }) => id === `${workspace}:${draftKey}`,
      )
      if (!stored) return null
      return {
        indexKey: `Comfy.Workflow.DraftIndex.v2:${workspace}`,
        draftKey,
        entry,
        payloadKey: `Comfy.Workflow.Draft.v2:${workspace}:${draftKey}`,
        payload: JSON.stringify(stored.payload),
      }
    }
  }
  return null
}

test.afterEach(async ({ comfyPage }) => {
  await comfyPage.workflow.setupWorkflowsDirectory({})
})

async function seedNullStoredWorkflowWithDraft(comfyPage: ComfyPage) {
  const { page } = comfyPage
  await comfyPage.workflow.setupWorkflowsDirectory({})
  await comfyPage.menu.topbar.saveWorkflow('default')

  await page.evaluate(() => {
    window.app!.graph.add(window.LiteGraph!.createNode('Note'))
    ;(
      window.app!.extensionManager as WorkspaceStore
    ).workflow.activeWorkflow!.changeTracker.captureCanvasState()
  })
  await expect
    .poll(async () => (await readDraft(page))?.payload.includes('Note'))
    .toBe(true)
  const draft = await readDraft(page)
  if (!draft) throw new Error(`No draft persisted for ${WORKFLOW_PATH}`)

  await comfyPage.menu.topbar.triggerTopbarCommand(['New'])
  await comfyPage.menu.topbar.closeWorkflowTab('default')

  await page.evaluate(
    async ({ path, draft }) => {
      const api = window.app!.api
      await api.storeUserData(path, 'null', {
        overwrite: true,
        stringify: false,
        throwOnError: true,
      })
      const stored = (await api.listUserDataFullInfo('workflows')).find(
        (file) => `workflows/${file.path}` === path,
      )
      if (!stored) throw new Error(`${path} was not stored`)
      const updatedAt = Math.max(Date.now(), stored.modified) + 1
      const payload = JSON.parse(draft.payload)
      localStorage.setItem(
        draft.payloadKey,
        JSON.stringify({ ...payload, updatedAt }),
      )
      const index = JSON.parse(
        localStorage.getItem(draft.indexKey) ??
          '{"v":2,"updatedAt":0,"order":[],"entries":{}}',
      )
      index.entries[draft.draftKey] = { ...draft.entry, updatedAt }
      if (!index.order.includes(draft.draftKey))
        index.order.push(draft.draftKey)
      index.updatedAt = updatedAt
      localStorage.setItem(draft.indexKey, JSON.stringify(index))
    },
    { path: WORKFLOW_PATH, draft },
  )
}

test.describe(
  'Workflow whose stored content is null',
  { tag: '@workflow' },
  () => {
    test.afterEach(async ({ comfyPage }) => {
      await comfyPage.workflow.setupWorkflowsDirectory({})
    })

    test('reusing it by name does not leave the app throwing on every edit and load', async ({
      comfyPage,
    }) => {
      const { page } = comfyPage
      await seedNullStoredWorkflowWithDraft(comfyPage)

      const pageErrors: string[] = []
      page.on('pageerror', (error) => pageErrors.push(error.message))
      await comfyPage.workflow.reloadAndWaitForApp()

      await comfyPage.dragDrop.dragAndDropFile('default.json', {
        waitForUpload: false,
      })
      await comfyPage.expectNodeCount(7)

      const canvas = page.locator('#graph-canvas')
      const box = await canvas.boundingBox()
      assert(box, 'Canvas is not visible')
      await page.mouse.move(box.x + box.width / 2, box.y + box.height - 40)
      await page.mouse.down()
      await page.mouse.move(box.x + box.width / 2 + 40, box.y + box.height - 20)
      await page.mouse.up()

      await comfyPage.menu.topbar.triggerTopbarCommand(['New'])
      await comfyPage.expectNodeCount(0)

      expect(pageErrors).toEqual([])

      const storedContent = await page.evaluate(async (path) => {
        const response = await window.app!.api.getUserData(path)
        return response.text()
      }, WORKFLOW_PATH)
      expect(storedContent).toBe('null')
      expect(await readDraft(page)).not.toBeNull()
    })
  },
)

test.describe(
  'Opening a workflow whose stored content is null',
  { tag: '@workflow' },
  () => {
    test.beforeEach(async ({ comfyPage }) => {
      await comfyPage.workflow.setupWorkflowsDirectory({
        'broken-null.json': 'null-content.txt',
      })
      await comfyPage.workflow.reloadAndWaitForApp()
    })

    test('tells the user it cannot be opened and offers to delete it', async ({
      comfyPage,
    }) => {
      const { page } = comfyPage
      const pageErrors: string[] = []
      page.on('pageerror', (error) => pageErrors.push(error.message))

      const { workflowsTab } = comfyPage.menu
      await workflowsTab.open()
      await workflowsTab.getPersistedItem('broken-null').click()

      const toast = comfyPage.toast.withText("Can't open this workflow")
      await expect(toast).toBeVisible()
      await expect(toast).toContainText('broken-null.json')
      expect(pageErrors).toEqual([])
      await test.info().attach('unreadable-workflow-toast', {
        body: await toast.screenshot(),
        contentType: 'image/png',
      })

      await toast.getByRole('button', { name: 'Delete' }).click()
      await comfyPage.confirmDialog.delete.click()
      await expect
        .poll(() => workflowsTab.getTopLevelSavedWorkflowNames())
        .not.toContain('broken-null')
    })
  },
)
