import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import {
  comfyExpect as expect,
  comfyPageFixture as test,
} from '@e2e/fixtures/ComfyPage'

test.use({ initialSettings: { 'Comfy.Workflow.Persist': true } })

async function failNewDraft(
  comfyPage: ComfyPage,
  fault: 'payload' | 'index',
  unreadable?: string,
) {
  test.setTimeout(60_000)
  const {
    page,
    workflow,
    menu: { topbar },
  } = comfyPage
  await workflow.loadWorkflow('widgets/multiline_single_node', {
    fileName: 'older',
  })
  await expect
    .poll(async () =>
      (await workflow.getDraftWorkflows()).some(
        (graph) => graph.nodes.length === 1,
      ),
    )
    .toBe(true)
  if (unreadable) {
    await topbar.openBlankWorkflows(1)
    await comfyPage.searchBoxV2.addNode('Note')
    await workflow.saveWorkflow(unreadable)
  }
  await page.evaluate((fault) => {
    const put = IDBObjectStore.prototype.put
    const set = Storage.prototype.setItem
    const fail = (key: string): never => {
      document.documentElement.dataset[key] = 'failed'
      throw new DOMException('Quota exceeded', 'QuotaExceededError')
    }
    IDBObjectStore.prototype.put = function (value, key) {
      if (fault === 'payload' && this.name === 'payloads')
        return fail('payload')
      return put.call(this, value, key)
    }
    Storage.prototype.setItem = function (key, value) {
      if (fault === 'index' && key.startsWith('Comfy.Workflow.DraftIndex.'))
        return fail('index')
      if (fault === 'payload' && key.startsWith('Comfy.Workflow.Draft.'))
        return fail('rescue')
      return set.call(this, key, value)
    }
    window.addEventListener(
      'restore-storage',
      () => {
        Storage.prototype.setItem = set
        IDBObjectStore.prototype.put = put
      },
      { once: true },
    )
  }, fault)
  await topbar.openBlankWorkflows(1)
  await comfyPage.searchBoxV2.addNode('Note')
  const failedName = await topbar.getActiveTabName()

  await expect(page.locator('html')).toHaveAttribute('data-' + fault, 'failed')
  if (fault === 'payload')
    await expect(page.locator('html')).toHaveAttribute('data-rescue', 'failed')
  return { page, workflow, topbar, failedName }
}
for (const fault of ['payload', 'index'] as const) {
  test(
    `opens a surviving tab after confirming exit on ${fault} failure`,
    { tag: '@slow' },
    async ({ comfyPage }) => {
      const { page, workflow, topbar, failedName } = await failNewDraft(
        comfyPage,
        fault,
      )
      const dialog = page.waitForEvent('dialog').then(async (d) => {
        await d.accept()
        return d.type()
      })
      await workflow.reloadAndWaitForApp()
      expect(await dialog).toBe('beforeunload')
      const names = await topbar.getTabNames()

      expect(names).toContain('older')
      expect(names).not.toContain(failedName)
      expect(await topbar.getActiveTabName()).toBe('older')
      await comfyPage.expectNodeCount(1)
      await expect(
        page.getByRole('textbox', { name: 'text', exact: true }),
      ).toHaveValue('Resize alignment probe text')
    },
  )

  test(
    `keeps edits on Stay and restores a successful retry on ${fault} failure`,
    { tag: '@slow' },
    async ({ comfyPage }) => {
      const { page, workflow, topbar, failedName } = await failNewDraft(
        comfyPage,
        fault,
      )
      const stay = page.waitForEvent('dialog')
      await page.close({ runBeforeUnload: true })
      const prompt = await stay
      expect(prompt.type()).toBe('beforeunload')
      await prompt.dismiss()
      await comfyPage.expectNodeCount(1)
      await page.evaluate(() =>
        window.dispatchEvent(new Event('restore-storage')),
      )
      // Advance past the five-second persistence backoff before the retry edit.
      await page.clock.setFixedTime(Date.now() + 6000)
      await comfyPage.searchBoxV2.addNode('Note', {
        position: { x: 650, y: 350 },
      })
      await expect
        .poll(async () =>
          (await workflow.getDraftWorkflows()).some(
            (w) => w.nodes.filter((n) => n.type === 'Note').length === 2,
          ),
        )
        .toBe(true)
      await workflow.reloadAndWaitForApp()
      expect(await topbar.getActiveTabName()).toBe(failedName)
      await comfyPage.expectNodeCount(2)
    },
  )
}

// https://github.com/Comfy-Org/ComfyUI_frontend/pull/26147#discussion_r5076720752
// https://github.com/Comfy-Org/ComfyUI_frontend/pull/26147#discussion_r5076002057
// https://github.com/Comfy-Org/ComfyUI_frontend/pull/26147#discussion_r5077456666
for (const status of [200, 403, 503]) {
  test(
    `skips an unreadable saved tab after losing the active draft (HTTP ${status})`,
    { tag: '@slow' },
    async ({ comfyPage }) => {
      const name = `unreadable-${crypto.randomUUID()}`
      await using _ = comfyPage.workflow.cleanupPersistedWorkflow(name)
      const url = `**/userdata/workflows%2F${name}.json*`
      const { page, workflow, topbar } = await failNewDraft(
        comfyPage,
        'payload',
        name,
      )
      await page.route(url, (route) =>
        route.fulfill({
          status,
          contentType: 'application/json',
          body: 'invalid JSON',
        }),
      )
      const read = page.waitForResponse(url)
      page.once('dialog', (dialog) => dialog.accept())
      await workflow.reloadAndWaitForApp()
      await read
      expect(await topbar.getActiveTabName()).toBe('older')
      await expect(
        page.getByRole('textbox', { name: 'text', exact: true }),
      ).toHaveValue('Resize alignment probe text')
    },
  )
}
