import { comfyPageFixture } from '@e2e/fixtures/ComfyPage'
import { NodeTemplatesHelper } from '@e2e/fixtures/helpers/NodeTemplatesHelper'
import { UserDataHelper } from '@e2e/fixtures/helpers/UserDataHelper'

export const nodeTemplatesFixture = comfyPageFixture.extend<{
  storedTemplates: { name: string; items: unknown }[]
  nodeTemplates: NodeTemplatesHelper
}>({
  storedTemplates: [[], { option: true }],
  nodeTemplates: async ({ comfyPage, storedTemplates }, use) => {
    const userData = new UserDataHelper(
      comfyPage.request,
      comfyPage.id,
      comfyPage.url,
    )
    const helper = new NodeTemplatesHelper(comfyPage, userData)
    await helper.reset()
    if (storedTemplates.length) await helper.store(storedTemplates)
    await comfyPage.workflow.reloadAndWaitForApp()
    await use(helper)
  },
})
