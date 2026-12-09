<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import { computed, onBeforeUnmount, ref } from 'vue'

import { getSharedExtensionRuntime } from '@/platform/extApi/loader'
import {
  executeExtTextCommand,
  extRegistryVersion,
  queryExtCompletions,
  resolveExtAssetMetadata
} from '@/platform/extApi/registryAccess'
import {
  SIMULACRUM_PACKS,
  activateSimulacrumPack,
  deactivateSimulacrumPack
} from '@/platform/extApi/simulacra/catalog'
import type { SimulacrumCategory } from '@/platform/extApi/simulacra/catalog'
import type {
  AssetMetadata,
  CompletionItem,
  DocumentUid,
  NodeId,
  NodeOverlayService,
  PackId
} from '@/platform/extApi/types'

import ExtApiDevWidgetPreview from './ExtApiDevWidgetPreview.vue'

// Script-side strings: dev-only panel kept out of src/locales.
const S = {
  heading: 'Extension API Simulacra Lab',
  subheading:
    'Toggle 19 ported example packs (14 B + 5 Hybrid H) running strictly against @comfyorg/ext (STABLE = false).',
  enableAll: 'Enable all',
  disableAll: 'Disable all',
  enable: 'Enable',
  disable: 'Disable',
  active: 'Active',
  inactive: 'Off',
  widgetSandbox: 'Custom Widget Sandbox',
  probesHeading: 'Live Registry Probes',
  probeCompletions: 'Probe <lora: completions',
  probeMetadata: 'Probe LoRA metadata',
  probeTextCmd: 'Probe Ctrl+ArrowUp',
  probeBadgeTray: 'Pulse multi-badge tray',
  probeEdit: 'Run doc.edit() on selected',
  probeOverlay: 'Pulse overlay on selected node',
  clearOverlay: 'Clear selected overlay',
  noSelection: 'Select a node on the canvas to test overlays.',
  emptyProbe: 'Run a probe to inspect live provider output.'
} as const

type CategoryFilter = 'all' | SimulacrumCategory

const CATEGORY_TABS: readonly {
  readonly id: CategoryFilter
  readonly label: string
}[] = [
  { id: 'all', label: 'All (19)' },
  { id: 'hybrid', label: 'Hybrid H (5)' },
  { id: 'flagship', label: 'Flagship' },
  { id: 'prompt', label: 'Prompt' },
  { id: 'workspace', label: 'Workspace' },
  { id: 'topology', label: 'Topology' },
  { id: 'media', label: 'Media' },
  { id: 'audio-color', label: 'Audio & Color' }
]

const SANDBOX_WIDGET_TYPES = SIMULACRUM_PACKS.flatMap(
  (pack) => pack.widgetTypes
)

const selectedCategory = ref<CategoryFilter>('all')
const selectedWidgetType = ref<string>(SANDBOX_WIDGET_TYPES[0] ?? 'LORA_STACK')
const probeSummary = ref<string>(S.emptyProbe)
const activeSetVersion = ref(0)

const filteredPacks = computed(() =>
  selectedCategory.value === 'all'
    ? SIMULACRUM_PACKS
    : SIMULACRUM_PACKS.filter(
        (pack) => pack.category === selectedCategory.value
      )
)

const activePackIds = computed(() => {
  void extRegistryVersion.value
  void activeSetVersion.value
  const runtime = getSharedExtensionRuntime()
  return new Set<string>(runtime.activePacks())
})

async function togglePack(packId: string): Promise<void> {
  const runtime = getSharedExtensionRuntime()
  if (activePackIds.value.has(packId)) {
    deactivateSimulacrumPack(runtime, packId)
  } else {
    await activateSimulacrumPack(runtime, packId)
  }
  activeSetVersion.value += 1
}

async function enableAll(): Promise<void> {
  const runtime = getSharedExtensionRuntime()
  for (const pack of filteredPacks.value) {
    if (!activePackIds.value.has(pack.id)) {
      await activateSimulacrumPack(runtime, pack.id)
    }
  }
  activeSetVersion.value += 1
}

function disableAll(): void {
  const runtime = getSharedExtensionRuntime()
  for (const pack of filteredPacks.value) {
    deactivateSimulacrumPack(runtime, pack.id)
  }
  activeSetVersion.value += 1
}

async function runCompletionProbe(): Promise<void> {
  const items: readonly CompletionItem[] = await queryExtCompletions({
    text: 'cinematic portrait <lora:flux',
    cursor: 29,
    trigger: '<lora:',
    nodeType: 'CLIPTextEncode'
  })
  probeSummary.value = JSON.stringify(items, null, 2)
}

async function runMetadataProbe(): Promise<void> {
  const meta: AssetMetadata | undefined = await resolveExtAssetMetadata(
    'loras',
    'flux_cinematic_v2.safetensors'
  )
  probeSummary.value = JSON.stringify(meta ?? null, null, 2)
}

function selectedNodeTarget():
  | { readonly docUid: DocumentUid; readonly nodeId: NodeId }
  | undefined {
  const runtime = getSharedExtensionRuntime()
  const doc = runtime.getActiveDocumentReader()
  const firstNodeId = doc?.getSelection()[0]
  if (!doc || !firstNodeId) return undefined
  return { docUid: doc.info.uid, nodeId: firstNodeId }
}

const DEV_PACK_ID = 'simulacra/devtools'
let devOverlays: Promise<NodeOverlayService> | undefined
onBeforeUnmount(() => getSharedExtensionRuntime().deactivatePack(DEV_PACK_ID))

function getDevOverlayService(): Promise<NodeOverlayService> {
  devOverlays ??= new Promise((resolve) => {
    void getSharedExtensionRuntime().activatePack(DEV_PACK_ID, (ctx) =>
      resolve(ctx.nodes)
    )
  })
  return devOverlays
}

function runFluentEditProbe(): void {
  const doc = getSharedExtensionRuntime().getActiveDocumentReader()
  const firstNodeId = doc?.getSelection()[0]
  if (!doc || !firstNodeId) {
    probeSummary.value = S.noSelection
    return
  }
  const result = doc.edit((tx) => {
    tx.node(firstNodeId)
      .title('Edited via doc.edit()')
      .color('#334155')
      .bgColor('#1e293b')
  })
  probeSummary.value = JSON.stringify(result, null, 2)
}

async function pulseSelectedOverlay(): Promise<void> {
  const target = selectedNodeTarget()
  if (!target) {
    probeSummary.value = S.noSelection
    return
  }
  const overlays = await getDevOverlayService()
  overlays.setStatus(target.docUid, target.nodeId, {
    level: 'warning',
    text: 'Simulacrum overlay (75%)'
  })
  overlays.setProgress(target.docUid, target.nodeId, 0.75)
  probeSummary.value = `Applied status + 75% progress to node ${target.nodeId}`
}

function runTextCommandProbe(): void {
  const result = executeExtTextCommand(
    'Ctrl+ArrowUp',
    {
      text: 'a red cat',
      selectionStart: 2,
      selectionEnd: 9,
      nodeType: 'CLIPTextEncode'
    },
    { inputType: 'STRING' }
  )
  probeSummary.value = result
    ? JSON.stringify(result, null, 2)
    : 'Activate "Core Extensions Bundle (Hybrid H)" to test Ctrl+ArrowUp.'
}

function pulseBadgeTrayProbe(): void {
  const target = selectedNodeTarget()
  if (!target) {
    probeSummary.value = S.noSelection
    return
  }
  const runtime = getSharedExtensionRuntime()
  const makeWriter = (packId: string) =>
    runtime.presentation.createEphemeralWriter(
      packId as PackId,
      target.docUid,
      {
        setStatus: () => {},
        setProgress: () => {},
        setEphemeralComponent: () => false,
        onAuditedEdit: () => {}
      }
    )
  makeWriter('simulacra/timing').setBadge(target.nodeId, 'timing', {
    text: '142ms',
    tone: 'ok',
    slot: 'header'
  })
  makeWriter('simulacra/cache').setBadge(target.nodeId, 'cache', {
    text: 'HIT',
    tone: 'info',
    slot: 'header'
  })
  const badges = runtime.presentation.getNodeBadges(
    target.docUid,
    target.nodeId
  )
  probeSummary.value = JSON.stringify(badges, null, 2)
}

async function clearSelectedOverlay(): Promise<void> {
  const target = selectedNodeTarget()
  if (!target) {
    probeSummary.value = S.noSelection
    return
  }
  const runtime = getSharedExtensionRuntime()
  runtime.presentation.clearPackEphemeral('simulacra/timing' as PackId)
  runtime.presentation.clearPackEphemeral('simulacra/cache' as PackId)
  const overlays = await getDevOverlayService()
  overlays.setStatus(target.docUid, target.nodeId, null)
  overlays.setProgress(target.docUid, target.nodeId, null)
  probeSummary.value = `Cleared overlay & badge tray on node ${target.nodeId}`
}

function categoryVariant(id: CategoryFilter): 'primary' | 'secondary' {
  return selectedCategory.value === id ? 'primary' : 'secondary'
}

function packStatusLabel(packId: string): string {
  return activePackIds.value.has(packId) ? S.active : S.inactive
}

function packStatusClass(packId: string): string {
  return activePackIds.value.has(packId)
    ? 'bg-primary/20 text-foreground'
    : 'bg-muted text-muted-foreground'
}

function packToggleLabel(packId: string): string {
  return activePackIds.value.has(packId) ? S.disable : S.enable
}

function packToggleVariant(packId: string): 'primary' | 'secondary' {
  return activePackIds.value.has(packId) ? 'secondary' : 'primary'
}

function widgetTabVariant(widgetType: string): 'primary' | 'secondary' {
  return selectedWidgetType.value === widgetType ? 'primary' : 'secondary'
}
</script>

<template>
  <div
    data-testid="ext-api-dev-panel"
    class="flex h-full flex-col gap-3 overflow-auto p-3 text-xs"
  >
    <div class="flex flex-wrap items-center justify-between gap-2">
      <div>
        <h3 class="text-sm font-semibold text-foreground">{{ S.heading }}</h3>
        <p class="text-muted-foreground">{{ S.subheading }}</p>
      </div>
      <div class="flex items-center gap-2">
        <span
          data-testid="ext-api-active-count"
          class="rounded-sm bg-muted px-2 py-0.5 font-mono text-2xs text-foreground"
        >
          {{ activePackIds.size }}
        </span>
        <Button
          data-testid="ext-api-enable-all"
          size="sm"
          variant="primary"
          @click="enableAll"
        >
          {{ S.enableAll }}
        </Button>
        <Button
          data-testid="ext-api-disable-all"
          size="sm"
          variant="secondary"
          @click="disableAll"
        >
          {{ S.disableAll }}
        </Button>
      </div>
    </div>

    <div class="flex flex-wrap gap-1.5">
      <Button
        v-for="cat in CATEGORY_TABS"
        :key="cat.id"
        size="sm"
        :variant="categoryVariant(cat.id)"
        @click="selectedCategory = cat.id"
      >
        {{ cat.label }}
      </Button>
    </div>

    <div class="grid grid-cols-1 gap-3 lg:grid-cols-2">
      <div class="flex flex-col gap-2">
        <div
          v-for="pack in filteredPacks"
          :key="pack.id"
          :data-testid="`ext-api-pack-${pack.id}`"
          class="flex flex-col gap-1.5 rounded-md border border-border bg-secondary/20 p-2.5"
        >
          <div class="flex items-center justify-between gap-2">
            <div class="flex flex-wrap items-center gap-2">
              <span class="font-semibold text-foreground">{{
                pack.label
              }}</span>
              <span
                class="rounded-sm bg-muted px-1.5 py-0.5 font-mono text-2xs text-muted-foreground"
              >
                {{ pack.sourcePack }}
              </span>
              <span
                class="rounded-sm px-1.5 py-0.5 text-2xs font-medium"
                :class="packStatusClass(pack.id)"
              >
                {{ packStatusLabel(pack.id) }}
              </span>
            </div>
            <Button
              size="sm"
              :variant="packToggleVariant(pack.id)"
              @click="togglePack(pack.id)"
            >
              {{ packToggleLabel(pack.id) }}
            </Button>
          </div>
          <p class="text-muted-foreground">{{ pack.summary }}</p>
          <div class="flex flex-wrap gap-1">
            <span
              v-for="cap in pack.capabilities"
              :key="cap"
              class="rounded-sm bg-secondary px-1.5 py-0.5 font-mono text-2xs text-foreground"
            >
              {{ cap }}
            </span>
          </div>
        </div>
      </div>

      <div class="flex flex-col gap-3">
        <div class="flex flex-col gap-2 rounded-md border border-border p-2.5">
          <div class="flex flex-col gap-1.5">
            <span class="font-semibold text-foreground">
              {{ S.widgetSandbox }}
            </span>
            <div class="flex flex-wrap items-center gap-1">
              <Button
                v-for="widgetType in SANDBOX_WIDGET_TYPES"
                :key="widgetType"
                size="sm"
                :variant="widgetTabVariant(widgetType)"
                @click="selectedWidgetType = widgetType"
              >
                {{ widgetType }}
              </Button>
            </div>
          </div>
          <ExtApiDevWidgetPreview :widget-type="selectedWidgetType" />
        </div>

        <div class="flex flex-col gap-2 rounded-md border border-border p-2.5">
          <span class="font-semibold text-foreground">
            {{ S.probesHeading }}
          </span>
          <div class="flex flex-wrap gap-1.5">
            <Button size="sm" variant="secondary" @click="runCompletionProbe">
              {{ S.probeCompletions }}
            </Button>
            <Button size="sm" variant="secondary" @click="runMetadataProbe">
              {{ S.probeMetadata }}
            </Button>
            <Button size="sm" variant="secondary" @click="runTextCommandProbe">
              {{ S.probeTextCmd }}
            </Button>
            <Button size="sm" variant="secondary" @click="pulseBadgeTrayProbe">
              {{ S.probeBadgeTray }}
            </Button>
            <Button size="sm" variant="secondary" @click="runFluentEditProbe">
              {{ S.probeEdit }}
            </Button>
            <Button size="sm" variant="secondary" @click="pulseSelectedOverlay">
              {{ S.probeOverlay }}
            </Button>
            <Button size="sm" variant="secondary" @click="clearSelectedOverlay">
              {{ S.clearOverlay }}
            </Button>
          </div>
          <pre
            class="max-h-36 overflow-auto rounded-sm border border-border bg-secondary/40 p-2 font-mono text-2xs text-foreground"
            >{{ probeSummary }}</pre>
        </div>
      </div>
    </div>
  </div>
</template>
