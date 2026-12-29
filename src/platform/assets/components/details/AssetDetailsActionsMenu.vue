<template>
  <Menu align="end" :modal="false" :items>
    <template #trigger>
      <Button
        size="icon"
        variant="muted-textonly"
        class="rounded-full text-white/70 hover:text-white"
        :aria-label="$t('mediaAsset.actions.moreOptions')"
        data-testid="asset-details-more"
      >
        <i class="icon-[lucide--ellipsis]" />
      </Button>
    </template>
  </Menu>
</template>

<script setup lang="ts">
import type { AssetItem } from '@comfyorg/assets-core/schema'
import Button from '@comfyorg/design-system/button/Button'
import type { MenuItem } from '@comfyorg/design-system/lib/menu/types'
import Menu from '@comfyorg/design-system/menu/Menu'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { useMediaAssetActions } from '@/platform/assets/composables/useMediaAssetActions'
import { useAssetEditorActions } from '@/platform/assets/integration/assetEditorActions'
import { detectNodeTypeFromFilename } from '@/platform/assets/integration/loaderNodeUtil'

const {
  asset,
  canDelete = false,
  hasWorkflow = false,
} = defineProps<{
  asset: AssetItem
  canDelete?: boolean
  hasWorkflow?: boolean
}>()

const emit = defineEmits<{
  delete: [asset: AssetItem]
  openWorkflow: []
  leave: []
}>()

const { t } = useI18n()
const {
  downloadAssets,
  addWorkflow,
  addToSelectedNode,
  exportWorkflow,
  copyFileName,
} = useMediaAssetActions()
const { canEditCanvas, findSelectedLoader } = useAssetEditorActions()

const loaderNodeType = computed(
  () => detectNodeTypeFromFilename(asset.name).nodeType,
)

async function thenLeave(done: boolean | Promise<boolean>) {
  if (await done) emit('leave')
}

const { flags } = useFeatureFlags()

const items = computed<MenuItem[]>(() => {
  const download: MenuItem = {
    label: t('mediaAsset.actions.download'),
    icon: 'icon-[lucide--download]',
    command: () => downloadAssets([asset]),
  }
  const insert: MenuItem = {
    label: t('assetDetails.insertIntoWorkflow'),
    icon: 'icon-[lucide--plus]',
    visible: loaderNodeType.value !== null,
    items: [
      {
        label: t('assetDetails.asNewNode', {
          nodeType: loaderNodeType.value,
        }),
        icon: 'icon-[lucide--plus]',
        disabled: () => !canEditCanvas(),
        command: () => thenLeave(canEditCanvas() && addWorkflow(asset)),
      },
      {
        label: t('assetDetails.intoSelectedNode'),
        icon: 'icon-[lucide--image-plus]',
        disabled: () => !findSelectedLoader(asset),
        command: () => thenLeave(addToSelectedNode(asset)),
      },
    ],
  }
  const openWorkflow: MenuItem = {
    label: t('mediaAsset.actions.openWorkflow'),
    icon: 'icon-[comfy--workflow]',
    visible: hasWorkflow,
    command: () => emit('openWorkflow'),
  }
  const exportWorkflowItem: MenuItem = {
    label: t('mediaAsset.actions.exportWorkflow'),
    icon: 'icon-[lucide--file-output]',
    visible: hasWorkflow,
    command: () => exportWorkflow(asset),
  }
  const copy: MenuItem = {
    label: t('assetDetails.copyFileName'),
    icon: 'icon-[lucide--copy]',
    command: () => copyFileName(asset),
  }
  const remove: MenuItem[] = [
    { separator: true, visible: canDelete },
    {
      label: t('mediaAsset.actions.delete'),
      icon: 'icon-[lucide--trash-2]',
      variant: 'destructive',
      visible: canDelete,
      command: () => emit('delete', asset),
    },
  ]
  if (!flags.lineagePanelEnabled)
    return [download, insert, openWorkflow, exportWorkflowItem, copy, ...remove]
  return [
    openWorkflow,
    insert,
    { separator: true, visible: hasWorkflow || loaderNodeType.value !== null },
    copy,
    exportWorkflowItem,
    download,
    ...remove,
  ]
})
</script>
