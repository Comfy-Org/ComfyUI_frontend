<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import { computed, ref } from 'vue'

import { getEcsRuntimeRevision } from '@/platform/extApiEcs/registryAccess'
import { getEcsExtensionRuntime } from '@/platform/extApiEcs/runtime'
import {
  ECS_SIMULACRUM_PACKS,
  disableAllEcsSimulacra,
  enableAllEcsSimulacra,
  toggleEcsSimulacrum
} from '@/platform/extApiEcs/simulacra/catalog'
import type { EcsSimulacrumCategory } from '@/platform/extApiEcs/simulacra/catalog'

// Script-side strings: dev-only panel kept out of src/locales.
const S = {
  heading: 'ECS Extension Simulacra Lab (Proposal D)',
  subheading:
    'Toggle 14 Bevy ECS simulacra packs running against @comfyorg/ext-ecs.',
  enableAll: 'Enable all',
  disableAll: 'Disable all',
  enable: 'Enable',
  disable: 'Disable',
  active: 'Active',
  inactive: 'Off',
  metricTick: 'World Tick',
  metricNodes: 'Nodes',
  metricPacks: 'Active Packs',
  metricAudited: 'Audited Edits'
} as const

type CategoryFilter = 'all' | EcsSimulacrumCategory

interface CategoryTab {
  readonly id: CategoryFilter
  readonly label: string
}

const CATEGORY_TABS: readonly CategoryTab[] = [
  { id: 'all', label: `All (${ECS_SIMULACRUM_PACKS.length})` },
  { id: 'flagship', label: 'Flagship' },
  { id: 'prompt', label: 'Prompt' },
  { id: 'workspace', label: 'Workspace' },
  { id: 'topology', label: 'Topology' },
  { id: 'media', label: 'Media' },
  { id: 'audio-color', label: 'Audio & Color' }
]

const selectedCategory = ref<CategoryFilter>('all')

const worldMetrics = computed(() => {
  void getEcsRuntimeRevision()
  const runtime = getEcsExtensionRuntime()
  const diagnostics = runtime.getDiagnostics()
  const snapshot = runtime.getWorldSnapshot()
  return {
    tick: snapshot.tick,
    nodeCount: snapshot.nodes.length,
    activePackCount: diagnostics.registries.counts.packs,
    auditedEditCount: diagnostics.auditedEdits.length
  }
})

const activePackIds = computed(() => {
  void getEcsRuntimeRevision()
  const diagnostics = getEcsExtensionRuntime().getDiagnostics()
  return new Set<string>(diagnostics.registries.packs)
})

const filteredPacks = computed(() =>
  selectedCategory.value === 'all'
    ? ECS_SIMULACRUM_PACKS
    : ECS_SIMULACRUM_PACKS.filter(
        (pack) => pack.category === selectedCategory.value
      )
)

function handleTogglePack(packId: string): void {
  toggleEcsSimulacrum(packId)
}

function handleEnableAll(): void {
  enableAllEcsSimulacra()
}

function handleDisableAll(): void {
  disableAllEcsSimulacra()
}

function categoryVariant(id: CategoryFilter): 'primary' | 'secondary' {
  return selectedCategory.value === id ? 'primary' : 'secondary'
}

function isPackActive(packId: string): boolean {
  return activePackIds.value.has(packId)
}

function packStatusLabel(packId: string): string {
  return isPackActive(packId) ? S.active : S.inactive
}

function packStatusClass(packId: string): string {
  return isPackActive(packId)
    ? 'bg-primary/20 text-foreground'
    : 'bg-muted text-muted-foreground'
}

function packToggleLabel(packId: string): string {
  return isPackActive(packId) ? S.disable : S.enable
}

function packToggleVariant(packId: string): 'primary' | 'secondary' {
  return isPackActive(packId) ? 'secondary' : 'primary'
}
</script>

<template>
  <div
    data-testid="ecs-dev-panel"
    class="flex h-full flex-col gap-3 overflow-auto p-3 text-xs"
  >
    <div class="flex flex-wrap items-center justify-between gap-2">
      <div>
        <h3 class="text-sm font-semibold text-foreground">{{ S.heading }}</h3>
        <p class="text-muted-foreground">{{ S.subheading }}</p>
      </div>
      <div class="flex items-center gap-2">
        <Button
          data-testid="ecs-enable-all"
          size="sm"
          variant="primary"
          @click="handleEnableAll"
        >
          {{ S.enableAll }}
        </Button>
        <Button
          data-testid="ecs-disable-all"
          size="sm"
          variant="secondary"
          @click="handleDisableAll"
        >
          {{ S.disableAll }}
        </Button>
      </div>
    </div>

    <div class="grid grid-cols-2 gap-2 sm:grid-cols-4">
      <div
        data-testid="ecs-metric-tick"
        class="flex flex-col gap-0.5 rounded-md border border-border bg-secondary/20 px-2.5 py-2"
      >
        <span class="text-2xs text-muted-foreground">{{ S.metricTick }}</span>
        <span class="font-mono text-sm font-semibold text-foreground">{{
          worldMetrics.tick
        }}</span>
      </div>
      <div
        data-testid="ecs-metric-nodes"
        class="flex flex-col gap-0.5 rounded-md border border-border bg-secondary/20 px-2.5 py-2"
      >
        <span class="text-2xs text-muted-foreground">{{ S.metricNodes }}</span>
        <span class="font-mono text-sm font-semibold text-foreground">{{
          worldMetrics.nodeCount
        }}</span>
      </div>
      <div
        data-testid="ecs-metric-packs"
        class="flex flex-col gap-0.5 rounded-md border border-border bg-secondary/20 px-2.5 py-2"
      >
        <span class="text-2xs text-muted-foreground">{{ S.metricPacks }}</span>
        <span class="font-mono text-sm font-semibold text-foreground">{{
          worldMetrics.activePackCount
        }}</span>
      </div>
      <div
        data-testid="ecs-metric-audited"
        class="flex flex-col gap-0.5 rounded-md border border-border bg-secondary/20 px-2.5 py-2"
      >
        <span class="text-2xs text-muted-foreground">{{
          S.metricAudited
        }}</span>
        <span class="font-mono text-sm font-semibold text-foreground">{{
          worldMetrics.auditedEditCount
        }}</span>
      </div>
    </div>

    <div class="flex flex-wrap gap-1.5">
      <Button
        v-for="cat in CATEGORY_TABS"
        :key="cat.id"
        :data-testid="'ecs-filter-' + cat.id"
        size="sm"
        :variant="categoryVariant(cat.id)"
        @click="selectedCategory = cat.id"
      >
        {{ cat.label }}
      </Button>
    </div>

    <div class="grid grid-cols-1 gap-2 lg:grid-cols-2">
      <div
        v-for="pack in filteredPacks"
        :key="pack.id"
        :data-testid="'ecs-pack-' + pack.id"
        class="flex flex-col gap-1.5 rounded-md border border-border bg-secondary/20 p-2.5"
      >
        <div class="flex items-center justify-between gap-2">
          <div class="flex flex-wrap items-center gap-2">
            <span class="font-semibold text-foreground">{{ pack.label }}</span>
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
            :data-testid="'ecs-toggle-' + pack.id"
            size="sm"
            :variant="packToggleVariant(pack.id)"
            @click="handleTogglePack(pack.id)"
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
  </div>
</template>
