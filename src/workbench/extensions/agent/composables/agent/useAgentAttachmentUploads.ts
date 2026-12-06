import { useI18n } from 'vue-i18n'

import { isHdrImageFilename } from '@comfyorg/shared-frontend-utils/formatUtil'
import { useToast } from '@/components/ui/toast/toastStore'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { useAssetsStore } from '@/platform/assets/stores/assetsStore'
import { findServerPreviewUrl } from '@/platform/assets/utils/assetPreviewUtil'
import { api } from '@/scripts/api'
import {
  MAX_ATTACHMENT_BYTES,
  useAttachment
} from '@/workbench/extensions/agent/composables/agent/useAttachment'
import { createAgentRestClient } from '@/workbench/extensions/agent/services/agent/agentRestClient'
import { useAgentComposerStore } from '@/workbench/extensions/agent/stores/agent/agentComposerStore'
import { isValidAgentAttachment } from '@/workbench/extensions/agent/utils/attachableFiles'

type AgentRestClient = ReturnType<typeof createAgentRestClient>

/** Uploads composer attachments into the shared composer draft, for any composer that sends to the agent. */
export function useAgentAttachmentUploads({
  draftScope,
  rest = createAgentRestClient()
}: {
  draftScope: () => string
  rest?: Pick<AgentRestClient, 'uploadImage'>
}) {
  const { t } = useI18n()
  const toast = useToast()
  const { flags } = useFeatureFlags()
  const assetsStore = useAssetsStore()
  const composerStore = useAgentComposerStore()
  let inputAssetRefresh: Promise<unknown> = Promise.resolve()

  function warnAttachment(message: string): void {
    toast.warning(message, { duration: 5000 })
  }

  function notifyDuplicateAttachments(names: string[]): void {
    toast.info(
      t(
        'agent.attachmentsAlreadyAdded',
        { name: names[0], count: names.length },
        names.length
      ),
      { duration: 3500 }
    )
  }

  const attachment = useAttachment({
    validate: isValidAgentAttachment,
    upload: async (file, signal) => {
      const uploaded = await rest.uploadImage(file, file.name, signal)
      const filename = uploaded.name ?? file.name
      return {
        ref: filename,
        url: isHdrImageFilename(file.name)
          ? undefined
          : api.apiURL(
              `/view?filename=${encodeURIComponent(filename)}&type=input`
            )
      }
    },
    resolveStoredPreview: async (file, ref) =>
      isHdrImageFilename(file.name)
        ? ((await findServerPreviewUrl(ref)) ?? undefined)
        : undefined,
    onUploaded: () => {
      inputAssetRefresh = inputAssetRefresh
        .then(() => assetsStore.inputAssets.loadNew())
        .catch(() => undefined)
    },
    maxBytes: () => flags.maxUploadSize ?? MAX_ATTACHMENT_BYTES,
    onError: warnAttachment,
    onDuplicate: notifyDuplicateAttachments,
    draftScope,
    staged: () => composerStore.attachments,
    stage: composerStore.addAttachment,
    stagedForSource: composerStore.attachmentsOwning,
    stageForSource: composerStore.addAttachmentForSource,
    update: composerStore.updateAttachment,
    remove: composerStore.removeAttachment
  })

  return { attachment, warnAttachment }
}
