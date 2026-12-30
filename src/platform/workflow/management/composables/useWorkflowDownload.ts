import { downloadBlob } from '@/base/common/downloadUtil'
import { t } from '@/i18n'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useDialogService } from '@/services/dialogService'

export function useWorkflowDownload() {
  const settingStore = useSettingStore()
  const dialogService = useDialogService()

  async function promptFilename(
    defaultName: string,
    extension = '.json',
  ): Promise<string | null> {
    if (!settingStore.get('Comfy.PromptFilename')) return defaultName
    const filename = await dialogService.prompt({
      title: t('workflowService.exportWorkflow'),
      message: t('workflowService.enterFilenamePrompt'),
      defaultValue: defaultName,
    })
    if (!filename) return null
    return filename.toLowerCase().endsWith(extension)
      ? filename
      : filename + extension
  }

  async function downloadJson(
    data: unknown,
    defaultName: string,
  ): Promise<boolean> {
    const json = JSON.stringify(data, null, 2)
    const filename = await promptFilename(defaultName)
    if (filename === null) return false
    downloadBlob(filename, new Blob([json], { type: 'application/json' }))
    return true
  }

  return { promptFilename, downloadJson }
}
