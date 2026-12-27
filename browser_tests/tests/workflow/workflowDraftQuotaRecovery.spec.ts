import {
  comfyExpect as expect,
  comfyPageFixture as test,
} from '@e2e/fixtures/ComfyPage'

test.describe('Workflow draft quota recovery', { tag: ['@slow'] }, () => {
  test.use({
    initialSettings: { 'Comfy.Workflow.Persist': true },
  })

  test('recovers a failed edit, preserves other drafts and accepts a later draft after quota pressure', async ({
    comfyPage,
  }) => {
    test.setTimeout(60_000)

    const topbar = comfyPage.menu.topbar
    let originalTabNames: string[] = []

    await test.step('edit two distinguishable unsaved workflows', async () => {
      await comfyPage.workflow.loadWorkflow('widgets/multiline_single_node', {
        fileName: 'quota-first',
      })
      await comfyPage.page
        .getByRole('textbox', { name: 'text', exact: true })
        .fill('The first prompt must survive quota pressure.')
      await comfyPage.workflow.loadWorkflow('widgets/multiline_single_node', {
        fileName: 'quota-second',
      })
      await comfyPage.page
        .getByRole('textbox', { name: 'text', exact: true })
        .fill('The second prompt must stay separate from the first.')
      await comfyPage.workflow.switchToTab('quota-first')
      await expect
        .poll(async () =>
          (await comfyPage.workflow.getDraftWorkflows()).flatMap((workflow) =>
            workflow.nodes.flatMap((node) =>
              Object.values(node.widgets_values ?? {}),
            ),
          ),
        )
        .toEqual(
          expect.arrayContaining([
            'The first prompt must survive quota pressure.',
            'The second prompt must stay separate from the first.',
          ]),
        )

      originalTabNames = await topbar.getTabNames()
    })

    await test.step('fail the payload write containing a new prompt edit', async () => {
      await comfyPage.page.evaluate(() => {
        const put = IDBObjectStore.prototype.put
        let failNextDraftPayload = true

        IDBObjectStore.prototype.put = function (value, key) {
          if (
            failNextDraftPayload &&
            this.name === 'payloads' &&
            JSON.stringify(value).includes(
              'This newly edited prompt must survive its failed native put.',
            )
          ) {
            failNextDraftPayload = false
            Reflect.set(window, 'workflowDraftQuotaFaultFired', true)
            throw new DOMException('Quota exceeded', 'QuotaExceededError')
          }

          return put.call(this, value, key)
        }
      })

      await comfyPage.page
        .getByRole('textbox', { name: 'text', exact: true })
        .fill('This newly edited prompt must survive its failed native put.')
      await comfyPage.workflow.switchToTab('quota-second')
      await expect
        .poll(() =>
          comfyPage.page.evaluate(() =>
            Reflect.get(window, 'workflowDraftQuotaFaultFired'),
          ),
        )
        .toBe(true)
    })

    await test.step('restore both edited drafts after reload', async () => {
      await comfyPage.workflow.reloadAndWaitForApp()

      await expect.poll(() => topbar.getTabNames()).toEqual(originalTabNames)
      await comfyPage.workflow.switchToTab('quota-first')
      await expect(
        comfyPage.page.getByRole('textbox', { name: 'text', exact: true }),
      ).toHaveValue(
        'This newly edited prompt must survive its failed native put.',
      )
      await comfyPage.workflow.switchToTab('quota-second')
      await expect(
        comfyPage.page.getByRole('textbox', { name: 'text', exact: true }),
      ).toHaveValue('The second prompt must stay separate from the first.')
    })

    await test.step('save a later unsaved workflow after the fault clears', async () => {
      await comfyPage.workflow.loadWorkflow('widgets/multiline_single_node', {
        fileName: 'quota-later',
      })
      await comfyPage.page
        .getByRole('textbox', { name: 'text', exact: true })
        .fill('A later prompt can still be saved after the quota fault.')
      await expect(topbar.tabs).toHaveCount(originalTabNames.length + 1)
      await comfyPage.workflow.switchToTab('quota-first')
      await expect
        .poll(async () =>
          (await comfyPage.workflow.getDraftWorkflows()).flatMap((workflow) =>
            workflow.nodes.flatMap((node) =>
              Object.values(node.widgets_values ?? {}),
            ),
          ),
        )
        .toContain('A later prompt can still be saved after the quota fault.')
    })

    await test.step('restore the later edit and original drafts after another reload', async () => {
      const recoveredTabNames = await topbar.getTabNames()

      await comfyPage.workflow.reloadAndWaitForApp()

      await expect.poll(() => topbar.getTabNames()).toEqual(recoveredTabNames)
      await comfyPage.workflow.switchToTab('quota-later')
      await expect(
        comfyPage.page.getByRole('textbox', { name: 'text', exact: true }),
      ).toHaveValue('A later prompt can still be saved after the quota fault.')
      await comfyPage.workflow.switchToTab('quota-first')
      await expect(
        comfyPage.page.getByRole('textbox', { name: 'text', exact: true }),
      ).toHaveValue(
        'This newly edited prompt must survive its failed native put.',
      )
      await comfyPage.workflow.switchToTab('quota-second')
      await expect(
        comfyPage.page.getByRole('textbox', { name: 'text', exact: true }),
      ).toHaveValue('The second prompt must stay separate from the first.')
    })
  })
})
