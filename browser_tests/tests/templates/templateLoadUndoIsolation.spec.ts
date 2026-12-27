import {
  comfyPageFixture as test,
  comfyExpect as expect,
} from '@e2e/fixtures/ComfyPage'

test.describe(
  'Template load undo isolation',
  { tag: ['@slow', '@workflow'] },
  () => {
    test.describe.configure({ timeout: 45_000 })

    for (const renderer of ['classic', 'vue'] as const) {
      test(
        `loading over a populated graph and undoing cannot restore prior IDs in ${renderer}`,
        { tag: renderer === 'vue' ? ['@vue-nodes'] : [] },
        async ({ comfyPage }) => {
          test.slow()
          await comfyPage.workflow.loadWorkflow('nodes/string_node_id')
          const priorIds = await comfyPage.page.evaluate(() =>
            window.app!.graph.nodes.map(({ id }) => String(id)),
          )

          await comfyPage.command.executeCommand('Comfy.BrowseTemplates')
          await expect(comfyPage.templates.content).toBeVisible()
          await comfyPage.page.getByRole('button', { name: 'Popular' }).click()
          const selectedTemplate = comfyPage.templates.allTemplateCards.first()
          const selectedTemplateName = (
            await selectedTemplate.innerText()
          ).trim()
          expect(selectedTemplateName.length).toBeGreaterThan(0)
          await selectedTemplate.click()
          await comfyPage.page
            .getByRole('button', { name: 'Just open', exact: true })
            .click()
          await expect(comfyPage.templates.content).toBeHidden()

          await comfyPage.expectNodeCountMinimum(2)
          const loadedState = await comfyPage.page.evaluate(() => ({
            ids: window.app!.graph.nodes.map(({ id }) => String(id)),
            types: window.app!.graph.nodes.map(({ type }) => type),
            links: [...window.app!.graph.links.values()].map((link) => [
              link.origin_id,
              link.origin_slot,
              link.target_id,
              link.target_slot,
            ]),
          }))
          expect(loadedState.types).toEqual([
            'MarkdownNote',
            'LoadImage',
            'SaveVideo',
            '2454ad83-157c-40dd-9f19-5daaf4041ce0',
          ])
          expect(loadedState.links).toHaveLength(2)
          expect(loadedState.ids.some((id) => priorIds.includes(id))).toBe(
            false,
          )

          await comfyPage.command.executeCommand('Comfy.Undo')
          await expect
            .poll(() =>
              comfyPage.page.evaluate(
                (previousIds) =>
                  window.app!.graph.nodes.some(({ id }) =>
                    previousIds.includes(String(id)),
                  ),
                priorIds,
              ),
            )
            .toBe(false)
        },
      )
    }
  },
)
