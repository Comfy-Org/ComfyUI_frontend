import { isHdrImageFilename } from '@comfyorg/shared-frontend-utils/formatUtil'
import { reportError } from '@comfyorg/telemetry/reportError'
import { watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useToast } from '@/components/ui/toast/toastStore'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { getDroppedAsset } from '@/platform/assets/integration/assetDrop'
import type { DroppedAsset } from '@/platform/assets/integration/assetDrop'
import { useAssetsStore } from '@/platform/assets/stores/assetsStore'
import { findServerPreviewUrl } from '@/platform/assets/utils/assetPreviewUtil'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { api } from '@/scripts/api'
import { fetchDroppedFile } from '@/utils/eventUtils'
import { createUuidv4 } from '@/utils/uuid'
import type { createAgentRestClient } from '@/workbench/extensions/agent/services/agent/agentRestClient'
import { useAgentComposerStore } from '@/workbench/extensions/agent/stores/agent/agentComposerStore'
import {
  agentAttachRefVerdict,
  agentAttachVerdict,
  isValidAgentAttachment,
} from '@/workbench/extensions/agent/utils/attachableFiles'
import { ownApiUrl } from '@/workbench/extensions/agent/utils/ownApiUrl'

import {
  MAX_ATTACHMENT_BYTES,
  MAX_TURN_ATTACHMENTS,
  useAttachment,
} from './useAttachment'

function getTypeSourceName(asset: DroppedAsset): string | undefined {
  return [asset.ref, asset.storedName].find(
    (name) => name && agentAttachRefVerdict(name) !== 'unknown',
  )
}

interface AgentAttachmentsOptions {
  uploadImage: ReturnType<typeof createAgentRestClient>['uploadImage']
  draftScope: () => string
  userId: () => string | undefined
}

/** Stages files and asset cards into the Agent composer draft. */
export function useAgentAttachments({
  uploadImage,
  draftScope,
  userId,
}: AgentAttachmentsOptions) {
  const { t } = useI18n()
  const toast = useToast()
  const { flags } = useFeatureFlags()
  const composerStore = useAgentComposerStore()
  const assetsStore = useAssetsStore()
  const workspaceStore = useTeamWorkspaceStore()

  let inputAssetRefresh: Promise<unknown> = Promise.resolve()

  function refreshInputAssetsAfterSettledBatch(): void {
    inputAssetRefresh = inputAssetRefresh
      .then(() => assetsStore.inputAssets.loadNew())
      .catch(() => undefined)
  }

  function warnAttachment(message: string): void {
    toast.warning(message, { duration: 5000 })
  }

  function notifyDuplicateAttachments(names: string[]): void {
    toast.info(
      t(
        'agent.attachmentsAlreadyAdded',
        { name: names[0], count: names.length },
        names.length,
      ),
      { duration: 3500 },
    )
  }

  const attachment = useAttachment({
    validate: isValidAgentAttachment,
    upload: async (file, signal) => {
      const uploaded = await uploadImage(file, file.name, signal)
      const filename = uploaded.name ?? file.name
      return {
        ref: filename,
        url: isHdrImageFilename(file.name)
          ? undefined
          : api.apiURL(
              `/view?filename=${encodeURIComponent(filename)}&type=input`,
            ),
      }
    },
    resolveStoredPreview: async (file, ref) =>
      isHdrImageFilename(file.name)
        ? ((await findServerPreviewUrl(ref)) ?? undefined)
        : undefined,
    onUploaded: refreshInputAssetsAfterSettledBatch,
    maxBytes: () => flags.maxUploadSize ?? MAX_ATTACHMENT_BYTES,
    onError: warnAttachment,
    onDuplicate: notifyDuplicateAttachments,
    draftScope,
    staged: () => composerStore.attachments,
    stage: composerStore.addAttachment,
    stagedForSource: composerStore.attachmentsOwning,
    stageForSource: composerStore.addAttachmentForSource,
    removedSourceKeys: composerStore.removedSourceKeys,
    removedSourceFiles: composerStore.removedSourceFiles,
    recordFile: composerStore.recordAttachmentFile,
    stagedFile: composerStore.attachmentFile,
    update: composerStore.updateAttachment,
    remove: composerStore.removeAttachment,
    discard: composerStore.discardAttachment,
  })

  watch(
    [
      userId,
      () => workspaceStore.activeWorkspaceId,
      () => assetsStore.deletingAssetIds.size,
    ],
    attachment.forgetUploads,
  )

  async function attachErrorReportFile(
    file: File,
    chipId: string,
  ): Promise<boolean> {
    const attachmentId = await attachment.addFile(file)
    if (!attachmentId) return false
    composerStore.updateAttachment(attachmentId, { errorReportChipId: chipId })
    return true
  }

  function stageAcceptedAssetCard(
    asset: DroppedAsset,
    ref: string,
    sourceKey: string,
  ): boolean {
    if (composerStore.attachments.some((item) => item.ref === ref)) {
      notifyDuplicateAttachments([asset.name])
      return false
    }
    if (composerStore.attachments.length >= MAX_TURN_ATTACHMENTS) {
      warnAttachment(
        t('agent.attachmentCountExceeded', { count: MAX_TURN_ATTACHMENTS }),
      )
      return false
    }
    const added = composerStore.addAttachment({
      id: `asset:${createUuidv4()}`,
      name: asset.name,
      ref,
      sourceKey,
      previewUrl: ownApiUrl(asset.previewUrl),
      mediaUrl: ownApiUrl(asset.mediaUrl),
      mediaKind: asset.kind,
    })
    if (!added) notifyDuplicateAttachments([asset.name])
    return added
  }

  async function attachDroppedAsset(
    dataTransfer: DataTransfer | null,
  ): Promise<boolean> {
    let asset: DroppedAsset | undefined
    try {
      asset = dataTransfer ? getDroppedAsset(dataTransfer) : undefined
      if (!asset) {
        warnAttachment(t('agent.assetNotAttachable'))
        return false
      }
      const uri = ownApiUrl(asset.uri)
      if (asset.uri && !uri && !asset.ref) {
        warnAttachment(t('agent.assetNotAttachable'))
        return false
      }
      return await stageDroppedAsset({ ...asset, uri })
    } catch (error) {
      reportError(error, {
        surface: 'agent',
        errorType: 'error_attaching_dropped_agent_asset',
      })
      warnAttachment(
        asset
          ? t('agent.assetLoadFailed', { name: asset.name })
          : t('agent.assetNotAttachable'),
      )
      return false
    }
  }

  async function stageDroppedAsset(asset: DroppedAsset): Promise<boolean> {
    const sourceKey = asset.ref ? `asset:${asset.ref}` : `uri:${asset.uri}`
    const typeSourceName = getTypeSourceName(asset)
    const verdict = typeSourceName
      ? agentAttachRefVerdict(typeSourceName)
      : agentAttachVerdict(asset.storedName ?? asset.name)
    if (verdict === 'rejected') {
      await attachment.addUnsupportedAsset(asset.name, sourceKey)
      return false
    }
    if (asset.ref && asset.kind !== 'other') {
      const ref = asset.ref
      return (
        (await attachment.inAdmissionOrder(
          () => stageAcceptedAssetCard(asset, ref, sourceKey),
          [asset.name],
        )) === true
      )
    }

    const result = await attachment.addDeferredFile(
      asset.name,
      (signal) =>
        fetchDroppedFile(
          typeSourceName
            ? { ...asset, name: asset.storedName ?? typeSourceName }
            : asset,
          {
            signal,
            nameFromSource: !typeSourceName,
            maxBytes: flags.maxUploadSize ?? MAX_ATTACHMENT_BYTES,
          },
        ),
      sourceKey,
    )
    if (result === 'fetch_failed')
      warnAttachment(t('agent.assetFetchFailed', { name: asset.name }))
    return result === 'uploaded'
  }

  return {
    addFiles: attachment.addFiles,
    attachDroppedAsset,
    attachErrorReportFile,
    cancelUpload: attachment.cancelUpload,
    cancelAllUploads: attachment.cancelAllUploads,
    derivingWorkflow: attachment.derivingWorkflow,
  }
}
