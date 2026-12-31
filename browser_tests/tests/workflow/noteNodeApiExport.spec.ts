import {
  zComfyApiWorkflow,
  zComfyWorkflow,
} from '@comfyorg/graph-model/workflowSchema'
import {
  comfyPageFixture as test,
  comfyExpect as expect,
} from '@e2e/fixtures/ComfyPage'

test.describe('Note Node API Export', { tag: '@node' }, () => {
  test('Export (API) download omits virtual nodes and Export download keeps them', async ({
    comfyPage,
  }) => {
    await comfyPage.workflow.loadWorkflow('nodes/note_with_ksampler')

    await test.step('API export omits both note nodes', async () => {
      const apiWorkflow = zComfyApiWorkflow.parse(
        await comfyPage.workflow.readDownload(() =>
          comfyPage.menu.topbar.exportWorkflowApi('note_api'),
        ),
      )
      expect(
        Object.entries(apiWorkflow).map(([id, node]) => [id, node.class_type]),
        'API export must contain only the executable node',
      ).toStrictEqual([['1', 'KSampler']])
    })

    await test.step('Workflow export preserves both note types', async () => {
      const workflow = zComfyWorkflow.parse(
        await comfyPage.workflow.readDownload(() =>
          comfyPage.menu.topbar.exportWorkflow('note_workflow'),
        ),
      )
      const exportedTypes = workflow.nodes.map((node) => node.type)
      expect(exportedTypes).toHaveLength(3)
      expect(
        exportedTypes,
        'Standard export must preserve both Note and MarkdownNote',
      ).toEqual(expect.arrayContaining(['KSampler', 'MarkdownNote', 'Note']))
    })
  })
})
