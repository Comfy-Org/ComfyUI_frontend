<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'

import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { createBounds } from '@/lib/litegraph/src/litegraph'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import type { SnippetStatus } from '@/workbench/extensions/agent/canvasSnippets/canvasSnippetStore'
import { useCanvasSnippetStore } from '@/workbench/extensions/agent/canvasSnippets/canvasSnippetStore'

import { seedGroups } from './snippetSeedGroups'

const { t } = useI18n()
const store = useCanvasSnippetStore()
const canvasStore = useCanvasStore()

const SEEDS: { status: SnippetStatus; question: string }[] = [
  { status: 'working', question: 'Make it sharper' },
  { status: 'done', question: 'Explain these settings' },
  { status: 'needsYou', question: 'Upscale this' },
  { status: 'failed', question: 'Why is this failing?' }
]

const asSnippetNodes = (group: readonly LGraphNode[]) =>
  group.map((node) => ({ id: String(node.id), title: node.title || node.type }))

const LOOSE_FRAME = 0.45

function frame(groups: readonly LGraphNode[][], zoom?: number): void {
  const lg = canvasStore.getCanvas()
  lg.deselectAll()
  const bounds = createBounds(groups.flat())
  if (bounds) lg.animateToBounds(bounds, { zoom })
}

function seedQueued(): void {
  const nodes: LGraphNode[] = canvasStore.getCanvas().graph?.nodes ?? []
  const [working, queued] = seedGroups(nodes, 2)
  if (!working || !queued) return
  store.clear()
  store.seedQueued(asSnippetNodes(working), asSnippetNodes(queued))
  frame([working, queued], LOOSE_FRAME)
}

function seedAll(): void {
  const nodes: LGraphNode[] = canvasStore.getCanvas().graph?.nodes ?? []
  const groups = seedGroups(nodes, SEEDS.length)
  store.clear()
  groups.forEach((group, i) =>
    store.seed(SEEDS[i].question, asSnippetNodes(group), SEEDS[i].status)
  )
  frame(groups)
}
</script>

<template>
  <div
    data-testid="canvas-snippet-seed"
    class="pointer-events-auto fixed bottom-14 left-14 flex items-center gap-1 rounded-lg border border-border bg-background p-1 text-xs shadow-md"
  >
    <span class="px-1.5 text-muted-foreground">{{
      t('agent.canvasSnippets.devSeed')
    }}</span>
    <Button size="sm" variant="secondary" @click="seedAll">
      {{ t('agent.canvasSnippets.seedStates') }}
    </Button>
    <Button size="sm" variant="secondary" @click="seedQueued">
      {{ t('agent.canvasSnippets.seedQueued') }}
    </Button>
    <Button size="sm" variant="muted-textonly" @click="store.clear()">
      {{ t('agent.canvasSnippets.clear') }}
    </Button>
  </div>
</template>
