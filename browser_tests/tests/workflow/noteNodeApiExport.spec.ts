import { readFile } from 'node:fs/promises'

import {
  zComfyApiWorkflow,
  zComfyWorkflow
} from '@comfyorg/graph-model/workflowSchema'
import {
  comfyPageFixture as test,
  comfyExpect as expect
} from '@e2e/fixtures/ComfyPage'
import type { ComfyPage } from '@e2e/fixtures/ComfyPage'

async function readDownload(
  comfyPage: ComfyPage,
  trigger: () => Promise<void>
): Promise<unknown> {
  const downloadPromise = comfyPage.page.waitForEvent('download')
  await trigger()
  const downloadPath = await (await downloadPromise).path()
  return JSON.parse(await readFile(downloadPath, 'utf8'))
}

test.describe('Note Node API Export', { tag: '@node' }, () => {
  test('Export (API) download omits virtual nodes and Export download keeps them', async ({
    comfyPage
  }) => {
    await comfyPage.settings.setSetting('Comfy.DevMode', true)
    await comfyPage.workflow.loadWorkflow('nodes/note_with_ksampler')

    const apiWorkflow = zComfyApiWorkflow.parse(
      await readDownload(comfyPage, async () => {
        await comfyPage.menu.topbar.triggerTopbarCommand([
          'File',
          'Export (API)'
        ])
        await comfyPage.menu.topbar.getSaveDialog().fill('note_api')
        await comfyPage.page.keyboard.press('Enter')
      })
    )
    expect(
      Object.entries(apiWorkflow).map(([id, node]) => [id, node.class_type]),
      'API export must contain only the executable node'
    ).toStrictEqual([['1', 'KSampler']])

    const workflow = zComfyWorkflow.parse(
      await readDownload(comfyPage, () =>
        comfyPage.menu.topbar.exportWorkflow('note_workflow')
      )
    )
    const exportedTypes = workflow.nodes.map((node) => node.type)
    expect(exportedTypes).toHaveLength(3)
    expect(
      exportedTypes,
      'Standard export must preserve both Note and MarkdownNote'
    ).toEqual(expect.arrayContaining(['KSampler', 'MarkdownNote', 'Note']))
  })
})
