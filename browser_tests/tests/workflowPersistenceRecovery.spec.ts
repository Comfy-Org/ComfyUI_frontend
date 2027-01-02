import assert from 'node:assert/strict'

import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'
import { readPersistedDraftPayloads } from '@e2e/fixtures/utils/draftStorage'
import { expect } from '@playwright/test'

const generateUniqueFilename = () =>
  `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`

test.describe('Workflow persistence recovery regressions', () => {
  test('Does not save a startup-only workflow and deduplicates load failures', async ({
    comfyPage,
  }) => {
    test.info().annotations.push({
      type: 'regression',
      description:
        'PR #14897 — startup graph loads and repeated lifecycle draft writes could emit repeated quota errors',
    })

    await comfyPage.settings.setSetting('Comfy.Workflow.Persist', true)
    await comfyPage.page.addInitScript(() => {
      const originalSetItem = Storage.prototype.setItem
      Storage.prototype.setItem = function (key: string, value: string) {
        if (
          key.startsWith('Comfy.Workflow.Draft.v2:') ||
          key.startsWith('Comfy.Workflow.DraftIndex.v2:') ||
          key.startsWith('Comfy.Workflow.DraftIndex.v3:')
        ) {
          throw new DOMException('Quota exceeded', 'QuotaExceededError')
        }
        return originalSetItem.call(this, key, value)
      }
    })

    await comfyPage.workflow.reloadAndWaitForApp()
    await comfyPage.workflow.waitForWorkflowIdle()
    await expect(comfyPage.toast.toastErrors).toHaveCount(0)

    await comfyPage.workflow.loadWorkflow('nodes/single_ksampler')
    await comfyPage.workflow.waitForWorkflowIdle()
    await expect(comfyPage.toast.toastErrors).toHaveCount(1)

    await comfyPage.workflow.loadWorkflow('nodes/single_ksampler')
    await comfyPage.workflow.waitForWorkflowIdle()
    await comfyPage.page.evaluate(() => {
      window.dispatchEvent(new Event('pagehide'))
      window.dispatchEvent(new Event('pagehide'))
    })

    await expect(comfyPage.toast.toastErrors).toHaveCount(1)
  })

  test('Restores a clean saved workflow viewport from its persisted draft', async ({
    comfyPage,
  }) => {
    test.info().annotations.push({
      type: 'regression',
      description:
        'PR #14897 — view-only drafts for saved workflows were deleted, so restart could fit the graph instead of restoring the last viewport',
    })

    await comfyPage.settings.setSetting('Comfy.Workflow.Persist', true)
    await comfyPage.settings.setSetting('Comfy.EnableWorkflowViewRestore', true)
    await comfyPage.workflow.loadWorkflow('nodes/single_ksampler')

    const workflowName = `viewport-${generateUniqueFilename()}`
    await comfyPage.menu.topbar.saveWorkflow(workflowName)
    await expect
      .poll(() => comfyPage.workflow.isCurrentWorkflowModified())
      .toBe(false)

    const draftSaveStartedAt = Date.now()
    const expectedScale = 0.73
    const expectedOffset: [number, number] = [143, -87]
    await comfyPage.canvasOps.setScale(expectedScale)
    await comfyPage.canvasOps.setOffset(expectedOffset)

    await comfyPage.page.evaluate(() =>
      window.dispatchEvent(new Event('pagehide')),
    )
    await comfyPage.workflow.waitForDraftIndexUpdatedSince(draftSaveStartedAt)

    const activePath = await comfyPage.workflow.getActiveWorkflowPath()
    expect(activePath).toBe(`workflows/${workflowName}.json`)
    assert(activePath, 'Expected an active saved workflow path')

    const readViewport = async () => {
      const id = await comfyPage.page.evaluate((path) => {
        for (const prefix of [
          'Comfy.Workflow.DraftIndex.v3:',
          'Comfy.Workflow.DraftIndex.v2:',
        ]) {
          for (const key of Object.keys(localStorage)) {
            if (!key.startsWith(prefix)) continue
            const index = JSON.parse(localStorage.getItem(key) ?? '{}') as {
              entries?: Record<string, { path?: string }>
            }
            const draftKey = Object.entries(index.entries ?? {}).find(
              ([, entry]) => entry.path === path,
            )?.[0]
            if (draftKey) return `${key.slice(prefix.length)}:${draftKey}`
          }
        }
      }, activePath)
      const drafts = await readPersistedDraftPayloads(comfyPage.page)
      const payload = drafts.find((draft) => draft.id === id)?.payload
      if (
        !payload ||
        typeof payload !== 'object' ||
        !('data' in payload) ||
        typeof payload.data !== 'string'
      )
        return null
      const workflow = JSON.parse(payload.data) as {
        extra?: { ds?: { scale?: number; offset?: number[] } }
      }
      return workflow.extra?.ds
    }
    await expect.poll(readViewport).toMatchObject({
      scale: expect.closeTo(expectedScale, 2),
      offset: [
        expect.closeTo(expectedOffset[0], 1),
        expect.closeTo(expectedOffset[1], 1),
      ],
    })

    await comfyPage.workflow.reloadAndWaitForApp()
    await comfyPage.workflow.waitForWorkflowIdle()

    await expect
      .poll(() => comfyPage.workflow.getActiveWorkflowPath())
      .toBe(activePath)
    await expect
      .poll(() => comfyPage.canvasOps.getScale())
      .toBeCloseTo(expectedScale, 2)
    await expect
      .poll(async () => (await comfyPage.canvasOps.getOffset())[0])
      .toBeCloseTo(expectedOffset[0], 1)
    await expect
      .poll(async () => (await comfyPage.canvasOps.getOffset())[1])
      .toBeCloseTo(expectedOffset[1], 1)
    await expect
      .poll(() => comfyPage.workflow.isCurrentWorkflowModified())
      .toBe(false)
  })
})
