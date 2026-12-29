import {
  comfyExpect as expect,
  comfyPageFixture as test,
} from '@e2e/fixtures/ComfyPage'
import { readPersistedDraftPayloads } from '@e2e/fixtures/utils/draftStorage'

import { hashPath } from '@/platform/workflow/persistence/base/hashUtil'

test.describe('Workflow drafts in IndexedDB', { tag: ['@slow'] }, () => {
  test.use({
    initialSettings: { 'Comfy.Workflow.Persist': true },
  })

  test('keeps saving drafts for many tabs while localStorage is nearly full', async ({
    comfyPage,
  }) => {
    test.setTimeout(90_000)
    const topbar = comfyPage.menu.topbar
    const { page } = comfyPage

    await test.step('fill localStorage until ~32 KB is left', async () => {
      await page.evaluate(() => {
        const chunk = (size: number) => 'x'.repeat(size)
        let size = 256 * 1024
        let i = 0
        while (size >= 1024) {
          try {
            localStorage.setItem(`e2e-quota-filler-${i}`, chunk(size))
            i++
          } catch {
            size = Math.floor(size / 2)
          }
        }
        let freed = 0
        while (freed < 16 * 1024 && i > 0) {
          const key = `e2e-quota-filler-${--i}`
          freed += localStorage.getItem(key)?.length ?? 0
          localStorage.removeItem(key)
        }
      })
    })

    let tabNames: string[] = []

    await test.step('open 40 unsaved workflows', async () => {
      await comfyPage.workflow.loadWorkflow('widgets/multiline_single_node', {
        fileName: 'quota-scale-edit',
      })
      await page
        .getByRole('textbox', { name: 'text', exact: true })
        .fill('An edited prompt survives forty tabs and a full localStorage.')
      await topbar.openBlankWorkflows(40 - (await topbar.tabs.count()))
      await comfyPage.workflow.switchToTab('quota-scale-edit')
      await expect
        .poll(() => comfyPage.workflow.getDraftWorkflows(), {
          timeout: 20_000,
        })
        .toHaveLength(40)
      tabNames = await topbar.getTabNames()
      expect(tabNames).toHaveLength(40)
    })

    await test.step('payloads are in IndexedDB, not localStorage', async () => {
      const localPayloadKeys = await page.evaluate(() =>
        Object.keys(localStorage).filter((key) =>
          key.startsWith('Comfy.Workflow.Draft.'),
        ),
      )
      expect(localPayloadKeys).toEqual([])
    })

    await test.step('all 40 tabs come back after a reload', async () => {
      await comfyPage.workflow.reloadAndWaitForApp()
      await expect.poll(() => topbar.getTabNames()).toEqual(tabNames)
      await comfyPage.workflow.switchToTab('quota-scale-edit')
      await expect(
        page.getByRole('textbox', { name: 'text', exact: true }),
      ).toHaveValue(
        'An edited prompt survives forty tabs and a full localStorage.',
      )
    })
  })

  test('moves drafts written by an older build out of localStorage', async ({
    comfyPage,
  }) => {
    const { page } = comfyPage
    const legacyPath = 'workflows/Legacy draft.json'

    const seeded =
      await test.step('prepare a recognizable legacy draft', async () => {
        await comfyPage.workflow.loadWorkflow('widgets/multiline_single_node', {
          nodes: {
            1: {
              widgets_values: ['A recognizable prompt from the legacy draft.'],
            },
          },
        })
        await comfyPage.menu.topbar.openBlankWorkflows(1)
        await comfyPage.workflow.switchToTab('multiline_single_node')
        await comfyPage.workflow.waitForDraftPersisted()

        return await page.evaluate(
          ({ path, draftKey }) => {
            const indexKey = Object.keys(localStorage).find((key) =>
              key.startsWith('Comfy.Workflow.DraftIndex.v3:'),
            )
            if (!indexKey) throw new Error('no IndexedDB-backed draft index')
            const scope = indexKey.slice('Comfy.Workflow.DraftIndex.v3:'.length)
            const updatedAt = Date.now()
            localStorage.setItem(
              `Comfy.Workflow.Draft.v2:${scope}:${draftKey}`,
              JSON.stringify({
                data: JSON.stringify(window.app!.graph.serialize()),
                updatedAt,
              }),
            )
            localStorage.setItem(
              `Comfy.Workflow.DraftIndex.v2:${scope}`,
              JSON.stringify({
                v: 2,
                updatedAt,
                order: [draftKey],
                entries: {
                  [draftKey]: {
                    path,
                    name: 'Legacy draft',
                    isTemporary: true,
                    updatedAt,
                  },
                },
              }),
            )
            return { scope, draftKey }
          },
          { path: legacyPath, draftKey: hashPath(legacyPath) },
        )
      })

    await test.step('reload into the IndexedDB-backed build', async () => {
      await comfyPage.workflow.reloadAndWaitForApp()
    })

    await test.step('verify migrated content and removal of legacy keys', async () => {
      await expect
        .poll(async () =>
          (await readPersistedDraftPayloads(page)).find(
            ({ id }) => id === `${seeded.scope}:${seeded.draftKey}`,
          ),
        )
        .toMatchObject({
          payload: {
            data: expect.stringContaining(
              'A recognizable prompt from the legacy draft.',
            ),
          },
        })
      const storage = await page.evaluate((scope) => {
        return {
          legacyKeys: Object.keys(localStorage).filter(
            (key) =>
              key.startsWith('Comfy.Workflow.Draft.v2:') ||
              key.startsWith('Comfy.Workflow.DraftIndex.v2:'),
          ),
          index: localStorage.getItem(`Comfy.Workflow.DraftIndex.v3:${scope}`),
        }
      }, seeded.scope)
      expect(storage.legacyKeys).toEqual([])
      expect(storage.index).toContain(legacyPath)
    })
  })
})
