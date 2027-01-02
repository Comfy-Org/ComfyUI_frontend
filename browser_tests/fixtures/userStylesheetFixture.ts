import { comfyPageFixture } from '@e2e/fixtures/ComfyPage'
import { UserDataHelper } from '@e2e/fixtures/helpers/UserDataHelper'

export const userStylesheetFixture = comfyPageFixture.extend<{
  saveUserStylesheet: (css: string) => Promise<void>
}>({
  saveUserStylesheet: async ({ comfyPage }, use) => {
    const userData = new UserDataHelper(
      comfyPage.request,
      comfyPage.id,
      comfyPage.url,
    )
    await use(async (css) => {
      await userData.write('user.css', css)
      await comfyPage.workflow.reloadAndWaitForApp()
    })
    await userData.delete('user.css')
  },
})
