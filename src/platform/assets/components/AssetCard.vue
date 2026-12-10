<template>
  <div
    data-testid="asset-card"
    data-component-id="AssetCard"
    :data-asset-id="asset.id"
    :aria-labelledby="titleId"
    :aria-describedby="descId"
    :tabindex="interactive ? 0 : -1"
    :class="
      cn(
        'flex h-full flex-col gap-2 overflow-hidden rounded-2xl bg-secondary p-2 transition-all duration-200 select-none',
        interactive &&
          'group m-0 appearance-none border-none bg-transparent text-left outline-4 outline-foreground outline-none hover:bg-secondary focus:bg-secondary focus:outline-solid',
        focused && 'bg-secondary outline-solid'
      )
    "
    @click.stop="interactive && $emit('focus', asset)"
    @focus="interactive && $emit('focus', asset)"
    @keydown.enter.self="interactive && handleKeyboardSelect()"
  >
    <div class="relative aspect-square w-full overflow-hidden rounded-xl">
      <div
        v-if="isLoading || error"
        class="flex size-full cursor-pointer items-center justify-center bg-linear-to-br from-smoke-400 via-smoke-800 to-charcoal-400"
      />
      <img
        v-else
        :src="asset.preview_url"
        :alt="displayName"
        class="size-full cursor-pointer object-cover"
      />

      <AssetBadgeGroup :badges="badges" />
      <IconGroup
        :class="
          cn(
            'invisible absolute top-2 right-2 group-hover:visible',
            assetMenuOpen && 'visible'
          )
        "
      >
        <Button
          :tooltip="$t('assetBrowser.modelInfo.title')"
          tooltip-side="bottom"
          :aria-label="$t('assetBrowser.modelInfo.title')"
          variant="secondary"
          size="sm"
          @click.stop="$emit('showInfo', asset)"
        >
          <i class="icon-[lucide--info]" />
        </Button>
        <Menu
          v-if="showAssetOptions"
          v-model:open="assetMenuOpen"
          :items="assetMenuItems"
          align="end"
        >
          <template #trigger>
            <Button
              size="sm"
              variant="secondary"
              icon="icon-[lucide--ellipsis]"
              :aria-label="$t('g.more')"
            />
          </template>
        </Menu>
      </IconGroup>
    </div>
    <div class="flex max-h-32 flex-auto flex-col justify-between gap-2">
      <Tooltip :disabled="!displayName" :delay-duration="tooltipDelay">
        <TooltipTrigger as-child>
          <h3
            :id="titleId"
            :class="
              cn(
                'm-0 line-clamp-2 text-sm font-semibold wrap-anywhere',
                'text-foreground'
              )
            "
          >
            {{ displayName }}
          </h3>
        </TooltipTrigger>
        <TooltipContent>{{ displayName }}</TooltipContent>
      </Tooltip>
      <Tooltip :disabled="!asset.secondaryText" :delay-duration="tooltipDelay">
        <TooltipTrigger as-child>
          <p
            :id="descId"
            :class="
              cn(
                'm-0 line-clamp-2 [display:-webkit-box] text-sm text-muted-foreground [-webkit-box-orient:vertical] [-webkit-line-clamp:2]'
              )
            "
          >
            {{ asset.secondaryText }}
          </p>
        </TooltipTrigger>
        <TooltipContent>{{ asset.secondaryText }}</TooltipContent>
      </Tooltip>
      <div class="mt-auto flex items-center justify-between gap-2">
        <div class="flex gap-3 text-xs text-muted-foreground">
          <span v-if="asset.stats.stars" class="flex items-center gap-1">
            <i class="icon-[lucide--star] size-3" />
            {{ asset.stats.stars }}
          </span>
          <span
            v-if="asset.stats.downloadCount"
            class="flex items-center gap-1"
          >
            <i class="icon-[lucide--download] size-3" />
            {{ asset.stats.downloadCount }}
          </span>
          <span v-if="formattedDate" class="flex items-center gap-1">
            <i class="icon-[lucide--clock] size-3" />
            {{ formattedDate }}
          </span>
        </div>
        <Button
          v-if="interactive"
          :tooltip="useDisabledReason"
          tooltip-side="top"
          variant="secondary"
          size="lg"
          :aria-disabled="!canUseAsset"
          :aria-label="useButtonLabel"
          :class="
            cn('shrink-0', !canUseAsset && 'cursor-not-allowed opacity-50')
          "
          @click.stop="handleSelect"
        >
          {{ $t('g.use') }}
          <Badge
            v-if="isNewlyImported"
            variant="dot"
            severity="contrast"
            class="absolute -top-0.5 -right-0.5"
          />
        </Button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, toValue, useId } from 'vue'
import { useI18n } from 'vue-i18n'

import { useImageQuiet } from '@/composables/useImageQuiet'
import IconGroup from '@comfyorg/design-system/button-group/IconGroup'
import Badge from '@comfyorg/design-system/badge/Badge'
import { showConfirmDialog } from '@/components/dialog/confirm/confirmDialog'
import Button from '@comfyorg/design-system/button/Button'
import Menu from '@comfyorg/design-system/menu/Menu'
import type { MenuItem } from '@comfyorg/design-system/lib/menu/types'
import Tooltip from '@comfyorg/design-system/tooltip/Tooltip'
import TooltipContent from '@comfyorg/design-system/tooltip/TooltipContent'
import TooltipTrigger from '@comfyorg/design-system/tooltip/TooltipTrigger'
import AssetBadgeGroup from '@/platform/assets/components/AssetBadgeGroup.vue'
import type { AssetDisplayItem } from '@/platform/assets/composables/useAssetBrowser'
import { assetService } from '@/platform/assets/services/assetService'
import { pendingServerFact } from '@/platform/serverFacts/pendingServerFact'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import { useProjectPermissions } from '@/platform/workspace/projects/useProjectPermissions'
import { getAssetCardTitle } from '@comfyorg/assets-core/metadata'
import { canCreateNodeForAsset } from '@/platform/assets/integration/resolveModelNodeFromAsset'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useAssetDownloadStore } from '@/platform/assets/stores/assetDownloadStore'
import { useDialogStore } from '@/stores/dialogStore'
import { cn } from '@comfyorg/tailwind-utils'

const {
  asset,
  interactive,
  focused,
  requireNodeProvider = false
} = defineProps<{
  asset: AssetDisplayItem
  interactive?: boolean
  focused?: boolean
  requireNodeProvider?: boolean
}>()

const emit = defineEmits<{
  focus: [asset: AssetDisplayItem]
  select: [asset: AssetDisplayItem]
  deleted: [asset: AssetDisplayItem]
  showInfo: [asset: AssetDisplayItem]
}>()

const { t, d } = useI18n()
const settingStore = useSettingStore()
const { closeDialog } = useDialogStore()
const { isDownloadedThisSession, acknowledgeAsset } = useAssetDownloadStore()

const badges = computed<AssetDisplayItem['badges']>(() =>
  asset.isWorkspaceLibrary
    ? [{ label: t('assetBrowser.library'), type: 'type' }, ...asset.badges]
    : asset.badges
)

const assetMenuOpen = ref(false)

const titleId = useId()
const descId = useId()

const displayName = computed(() => getAssetCardTitle(asset))

// Format at render so locale switches re-flow; the upstream WeakMap caches
// AssetItem -> AssetDisplayItem by reference, which would otherwise pin the
// formatted string to whichever locale was active when first transformed.
const formattedDate = computed(() =>
  asset.created_at
    ? d(new Date(asset.created_at), { dateStyle: 'short' })
    : undefined
)

const isNewlyImported = computed(() => isDownloadedThisSession(asset.id))

const { can } = useProjectPermissions()
const showAssetOptions = computed(() => {
  if (asset.is_immutable ?? true) return false
  if (!useProjectsStore().available) return true
  if (typeof asset.can_modify === 'boolean') return asset.can_modify
  return pendingServerFact('BE-28874', can('project.assets', 'write_own'))
})
const canUseAsset = computed(
  () => !requireNodeProvider || canCreateNodeForAsset(asset)
)
const useDisabledReason = computed(() =>
  canUseAsset.value ? undefined : t('assetBrowser.useDisabledNoProvider')
)
const useButtonLabel = computed(() =>
  canUseAsset.value
    ? t('g.use')
    : `${t('g.use')}: ${t('assetBrowser.useDisabledNoProvider')}`
)

const tooltipDelay = computed<number>(() =>
  settingStore.get('LiteGraph.Node.TooltipDelay')
)

const { isLoading, error } = useImageQuiet({
  src: asset.preview_url ?? '',
  alt: displayName.value
})

function handleSelect() {
  if (!canUseAsset.value) {
    emit('focus', asset)
    return
  }
  acknowledgeAsset(asset.id)
  emit('select', asset)
}

function handleKeyboardSelect() {
  if (!canUseAsset.value) return
  emit('select', asset)
}

function confirmDeletion() {
  assetMenuOpen.value = false
  const assetName = toValue(displayName)
  const promptText = ref<string>(t('assetBrowser.deletion.body'))
  const optionsDisabled = ref(false)
  const confirmDialog = showConfirmDialog({
    headerProps: {
      title: t('assetBrowser.deletion.header')
    },
    props: {
      promptText
    },
    footerProps: {
      cancelText: t('g.cancel'),
      confirmText: t('g.delete'),
      confirmClass: cn(
        'bg-destructive ring-foreground hover:bg-destructive/80 focus:bg-destructive/80 focus:ring'
      ),
      optionsDisabled,
      onCancel: () => {
        closeDialog(confirmDialog)
      },
      onConfirm: async () => {
        optionsDisabled.value = true
        try {
          promptText.value = t('assetBrowser.deletion.inProgress', {
            assetName
          })
          await assetService.deleteAsset(asset.id)
          promptText.value = t('assetBrowser.deletion.complete', {
            assetName
          })
          await new Promise((resolve) => setTimeout(resolve, 1_000))
          emit('deleted', asset)
        } catch (err: unknown) {
          console.error(err)
          promptText.value = t('assetBrowser.deletion.failed', {
            assetName
          })
          await new Promise((resolve) => setTimeout(resolve, 3_000))
        } finally {
          closeDialog(confirmDialog)
        }
      }
    }
  })
}

const assetMenuItems = computed<MenuItem[]>(() => [
  {
    label: () => t('g.delete'),
    icon: 'icon-[lucide--trash-2]',
    command: confirmDeletion
  }
])
</script>
