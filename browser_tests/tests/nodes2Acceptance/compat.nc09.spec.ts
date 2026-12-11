import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import {
  comfyExpect as expect,
  comfyPageFixture as test
} from '@e2e/fixtures/ComfyPage'
import {
  PACK_RENDERERS,
  PACK_TAGS,
  addPackNode,
  expectPackLoaded,
  showEmptyGraphAtZoomOne
} from '@e2e/fixtures/helpers/nodes2AcceptancePacks'
import { textAreaOf } from '@e2e/fixtures/helpers/nodes2AcceptancePacks.customScripts'

function suggestionLists(comfyPage: ComfyPage) {
  const { page } = comfyPage
  return page
    .locator('.pysssss-autocomplete')
    .or(page.getByRole('listbox', { name: 'Prompt suggestions' }))
    .filter({ hasText: 'embedding:' })
}

async function typeIntoPrompt(comfyPage: ComfyPage, text: string) {
  const id = await addPackNode(
    comfyPage,
    'CLIPTextEncode',
    [200, 200],
    [400, 200]
  )
  const textArea = await textAreaOf(comfyPage, id)
  await textArea.click()
  await comfyPage.page.keyboard.type(text)
  return textArea
}

for (const renderer of PACK_RENDERERS) {
  test.describe(
    `NC-09 ComfyUI-Custom-Scripts autocomplete on ${renderer.name}`,
    { tag: [...PACK_TAGS, '@node', ...renderer.tags] },
    () => {
      test.beforeEach(async ({ comfyPage }) => {
        await expectPackLoaded(comfyPage, 'ComfyUI-Custom-Scripts')
        await showEmptyGraphAtZoomOne(comfyPage)
      })

      test('NC-09 autocomplete offers one suggestion list and inserts the word', async ({
        comfyPage
      }) => {
        const textArea = await typeIntoPrompt(comfyPage, 'embed')

        await expect(suggestionLists(comfyPage)).toHaveCount(1)
        await expect(suggestionLists(comfyPage)).toBeVisible()
        await comfyPage.page.keyboard.press('Enter')
        await expect(textArea).toHaveValue(/^embedding:/)
      })

      test('NC-09 loading and typing raise no page errors', async ({
        comfyPage
      }) => {
        const pageErrors: string[] = []
        comfyPage.page.on('pageerror', (error) =>
          pageErrors.push(error.message)
        )
        await comfyPage.workflow.reloadAndWaitForApp()
        await showEmptyGraphAtZoomOne(comfyPage)

        await typeIntoPrompt(comfyPage, 'embed')

        await expect
          .poll(() =>
            comfyPage.page.evaluate(() =>
              window.app!.extensions.map((extension) => extension.name)
            )
          )
          .toContain('pysssss.AutoCompleter')
        expect(pageErrors).toEqual([])
      })
    }
  )
}
