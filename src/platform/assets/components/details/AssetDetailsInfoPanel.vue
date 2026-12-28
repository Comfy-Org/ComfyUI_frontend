<template>
  <aside
    class="relative flex max-h-2/5 w-full shrink-0 flex-col overflow-hidden rounded-xl bg-white/6 text-white lg:max-h-none lg:w-[clamp(340px,27vw,420px)]"
    data-testid="asset-details-info"
  >
    <div
      class="flex h-13 shrink-0 items-end border-b border-white/8 pr-24 pl-5"
    >
      <span class="flex h-11 items-center text-sm font-semibold">
        {{ $t('assetDetails.details') }}
      </span>
    </div>
    <div class="absolute top-3 right-3 flex items-center gap-1">
      <AssetDetailsActionsMenu
        :asset
        :can-delete
        :has-workflow
        @delete="emit('delete', $event)"
        @open-workflow="openAsWorkflow"
        @leave="emit('leave')"
      />
      <DialogClose>
        <Button
          size="icon"
          variant="muted-textonly"
          class="rounded-full text-white/70 hover:text-white"
          :aria-label="$t('g.close')"
        >
          <i class="icon-[lucide--x]" />
        </Button>
      </DialogClose>
    </div>

    <div
      ref="scroller"
      class="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto"
      tabindex="0"
      role="group"
      :aria-label="$t('assetDetails.details')"
    >
      <LineageTrail v-model:trail="trail" :root="root ?? asset">
        <header class="px-5 pt-4 pb-2.5">
          <DialogTitle
            class="m-0 line-clamp-2 text-base/6 wrap-anywhere text-white"
            :title="getAssetDisplayName(asset)"
          >
            {{ getAssetDisplayName(asset) }}
          </DialogTitle>
          <p class="m-0 mt-1 text-xs/5 text-white/70">{{ subtitle }}</p>
          <ul
            v-if="facts.length > 0"
            class="m-0 mt-3 flex list-none flex-wrap gap-1.5 p-0"
            :aria-label="$t('assetDetails.fileFacts')"
          >
            <li
              v-for="(fact, at) in facts"
              :key="at"
              class="flex h-6 items-center rounded-md bg-white/6 px-2 text-xs font-normal"
            >
              {{ fact }}
            </li>
          </ul>
        </header>

        <AssetLineageSections
          :key="asset.id"
          :asset-id="identity?.id"
          :file-name="getAssetDisplayName(asset)"
          :is-upload
          :is-hidden="trail.at(-1)?.kind === 'copies'"
          @open="trail = [...trail, $event]"
        >
          <template #default="{ editedAsset }">
            <AssetDetailsSection
              v-if="savedIn"
              :title="$t('assetDetails.savedIn')"
            >
              <p class="m-0 flex min-w-0 items-baseline gap-1.5 text-sm">
                <span class="truncate" :title="savedIn.folder">
                  {{ savedIn.folder }}
                </span>
                <span class="shrink-0 text-muted-foreground" aria-hidden="true">
                  ·
                </span>
                <span class="shrink-0 text-muted-foreground">
                  {{ savedIn.source }}
                </span>
              </p>
            </AssetDetailsSection>

            <AssetDetailsSection
              v-if="rows.length > 0 || identityRows.length > 0"
              :title="$t('assetDetails.assetDetails')"
            >
              <dl class="m-0 flex flex-col gap-1.5 text-xs">
                <div
                  v-for="row in rows"
                  :key="row.label"
                  class="flex items-baseline justify-between gap-4"
                >
                  <dt class="shrink-0 text-white/70">{{ row.label }}</dt>
                  <dd class="m-0 min-w-0 truncate font-normal tabular-nums">
                    {{ row.value }}
                  </dd>
                </div>
                <AssetDetailsCopyRow
                  v-for="row in identityRows"
                  :key="`${row.label}:${row.value}`"
                  v-bind="row"
                />
              </dl>
              <LineageOrigin
                v-if="editedAsset"
                :asset="editedAsset"
                :file-name="getAssetDisplayName(asset)"
                @open-file="trail = [...trail, { kind: 'file', asset: $event }]"
              />
            </AssetDetailsSection>
          </template>
        </AssetLineageSections>
      </LineageTrail>
    </div>

    <div class="mx-4 flex shrink-0 flex-col gap-2 pt-3.5 pb-4 empty:hidden">
      <ExportHistoryDialog
        v-if="identity"
        :key="identity.id"
        :asset-id="identity.id"
      />
      <Button
        v-if="hasWorkflow"
        variant="secondary"
        class="h-9 bg-white/7 text-sm text-white hover:bg-white/11"
        data-testid="asset-details-open-workflow"
        :disabled="isOpeningWorkflow"
        @click="openAsWorkflow"
      >
        <i class="icon-[comfy--workflow]" />
        {{ $t('assetDetails.openAsWorkflow') }}
      </Button>
    </div>
  </aside>
</template>

<script setup lang="ts">
import {
  getAssetDisplayName,
  getAssetMetadataDimensions,
  getAssetSubfolder,
  getAssetType,
  INPUT_TAG,
} from '@comfyorg/assets-core/metadata'
import type { ImageDimensions } from '@comfyorg/assets-core/metadata'
import type { AssetItem } from '@comfyorg/assets-core/schema'
import Button from '@comfyorg/design-system/button/Button'
import DialogClose from '@comfyorg/design-system/dialog/DialogClose'
import DialogTitle from '@comfyorg/design-system/dialog/DialogTitle'
import { formatSize } from '@comfyorg/shared-frontend-utils/formatUtil'
import { computed, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import {
  getAssetType as getTagAssetType,
  isGeneratedTempOutput,
} from '@/platform/assets/adapters/outputAssetMappers'
import AssetDetailsActionsMenu from '@/platform/assets/components/details/AssetDetailsActionsMenu.vue'
import AssetDetailsCopyRow from '@/platform/assets/components/details/AssetDetailsCopyRow.vue'
import AssetDetailsSection from '@/platform/assets/components/details/AssetDetailsSection.vue'
import { useCloudAssetIdentity } from '@/platform/assets/composables/useCloudAssetIdentity'
import { useMediaAssetActions } from '@/platform/assets/composables/useMediaAssetActions'
import AssetLineageSections from '@/platform/assets/lineage/AssetLineageSections.vue'
import ExportHistoryDialog from '@/platform/assets/lineage/ExportHistoryDialog.vue'
import LineageOrigin from '@/platform/assets/lineage/LineageOrigin.vue'
import type { LineageStep } from '@/platform/assets/lineage/lineageTrail'
import LineageTrail from '@/platform/assets/lineage/LineageTrail.vue'
import type { AssetViewerKind } from '@/platform/assets/utils/assetViewer'
import { resolveAssetViewer } from '@/platform/assets/utils/assetViewer'
import { isCloud } from '@/platform/distribution/types'
import { supportsWorkflowMetadata } from '@/platform/workflow/utils/workflowExtractionUtil'

const KIND_LABEL_KEYS: Record<AssetViewerKind, string> = {
  image: 'assetDetails.kind.image',
  hdr: 'assetDetails.kind.image',
  video: 'assetDetails.kind.video',
  audio: 'assetDetails.kind.audio',
  text: 'assetDetails.kind.text',
  '3d': 'assetDetails.kind.model',
  none: 'assetDetails.kind.file',
}

const HAS_TIME_ZONE = /(?:Z|[+-]\d{2}:?\d{2})$/i

const {
  asset,
  root,
  loadedImageSize,
  canDelete = false,
} = defineProps<{
  asset: AssetItem
  canDelete?: boolean
  /** The asset the dialog was opened with, where the breadcrumb starts. */
  root?: AssetItem
  /** The size of the image as the viewer loaded it, used when the asset record has none. */
  loadedImageSize?: ImageDimensions
}>()

const trail = defineModel<LineageStep[]>('trail', { default: () => [] })

const emit = defineEmits<{
  delete: [asset: AssetItem]
  leave: []
}>()

const { t, locale } = useI18n()
const { openWorkflow } = useMediaAssetActions()

function positive(value: unknown): number | undefined {
  return typeof value === 'number' && value > 0 ? value : undefined
}

function formatClock(seconds: number) {
  const total = Math.round(seconds)
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const padded = (value: number) => value.toString().padStart(2, '0')
  const clock = `${hours > 0 ? padded(minutes) : minutes}:${padded(total % 60)}`
  return hours > 0 ? `${hours}:${clock}` : clock
}

const scroller = useTemplateRef<HTMLElement>('scroller')
watch([() => asset.id, trail], () => scroller.value?.scrollTo({ top: 0 }))

const kind = computed(() => resolveAssetViewer(asset))

const { flags } = useFeatureFlags()

const isUpload = computed(() => savedInRoot(asset) === 'input')

const hasWorkflow = computed(() => {
  const type = getTagAssetType(asset.tags)
  return (
    type === 'output' ||
    isGeneratedTempOutput(asset) ||
    (type === 'input' && supportsWorkflowMetadata(asset.name))
  )
})

const openingWorkflowFor = ref(new Set<string>())
const isOpeningWorkflow = computed(() => openingWorkflowFor.value.has(asset.id))

async function openAsWorkflow() {
  const requested = asset.id
  if (openingWorkflowFor.value.has(requested)) return
  openingWorkflowFor.value.add(requested)
  try {
    const opened = await openWorkflow(asset)
    if (opened && asset.id === requested) emit('leave')
  } finally {
    openingWorkflowFor.value.delete(requested)
  }
}

const createdAt = computed(() => {
  const value = asset.created_at
  const asUtc = HAS_TIME_ZONE.test(value) ? value : `${value}Z`
  const time = Date.parse(asUtc)
  return Number.isNaN(time) ? undefined : time
})

function formatCreated() {
  if (createdAt.value === undefined) return undefined
  return new Intl.DateTimeFormat(locale.value, {
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
  }).format(createdAt.value)
}

const subtitle = computed(() => {
  const label = t(KIND_LABEL_KEYS[kind.value])
  const date = formatCreated()
  if (!date) return label
  const created = t(
    'assetDetails.createdOn',
    { date },
    { escapeParameter: false },
  )
  return `${label} · ${created}`
})

const extension = computed(() => {
  const filename = asset.name.slice(asset.name.lastIndexOf('/') + 1)
  const dot = filename.lastIndexOf('.')
  return dot > 0 ? filename.slice(dot + 1).toUpperCase() : undefined
})

const facts = computed(() => {
  const dimensions =
    getAssetMetadataDimensions(asset) ??
    (kind.value === 'image' ? loadedImageSize : undefined)
  const size = positive(asset.size)
  return [
    extension.value,
    dimensions && `${dimensions.width} × ${dimensions.height}`,
    size && formatSize(size),
  ].filter((fact): fact is string => !!fact)
})

const showsOnlyLineage = computed(
  () => flags.lineagePanelEnabled && !flags.assetManagementEnabled,
)

const rows = computed(() => {
  if (showsOnlyLineage.value) return []
  const duration = positive(asset.metadata?.duration)
  const fps = positive(asset.metadata?.fps)
  const frames = positive(asset.metadata?.frame_count)
  const number = new Intl.NumberFormat(locale.value, {
    maximumFractionDigits: 2,
  })
  return [
    duration && {
      label: t('assetDetails.duration'),
      value: formatClock(duration),
    },
    fps && {
      label: t('assetDetails.frameRate'),
      value: t('assetDetails.fps', { fps: number.format(fps) }),
    },
    frames && {
      label: t('assetDetails.frames'),
      value: number.format(frames),
    },
  ].filter((row) => !!row)
})

const identity = useCloudAssetIdentity(() =>
  flags.lineagePanelEnabled ? asset : undefined,
)

const identityRows = computed(() => {
  const { id, hash } = identity.value ?? {}
  return [
    id && {
      label: t('assetDetails.assetId'),
      copyLabel: t('assetDetails.copyAssetId'),
      value: id,
    },
    hash && {
      label: t('assetDetails.contentHash'),
      copyLabel: t('assetDetails.copyContentHash'),
      value: hash,
    },
  ].filter((row) => !!row)
})

type SavedInRoot = 'temp' | 'input' | 'output'

const SOURCE_KEYS: Record<SavedInRoot, string> = {
  temp: 'sideToolbar.labels.generated',
  input: 'sideToolbar.labels.imported',
  output: 'sideToolbar.labels.generated',
}

function isImported(item: AssetItem) {
  return item.tags.includes(INPUT_TAG) || getAssetType(item) === 'input'
}

function savedInRoot(item: AssetItem): SavedInRoot {
  if (isGeneratedTempOutput(item)) return 'temp'
  return isImported(item) ? 'input' : 'output'
}

function loaderFolder(item: AssetItem) {
  const loaderPath = item.loader_path ?? ''
  return loaderPath.slice(0, Math.max(loaderPath.lastIndexOf('/'), 0))
}

const savedIn = computed(() => {
  if (isCloud) return undefined
  const root = savedInRoot(asset)
  const subfolder = getAssetSubfolder(asset) || loaderFolder(asset)
  return {
    folder: [root, subfolder].filter(Boolean).join('/'),
    source: t(SOURCE_KEYS[root]),
  }
})
</script>
