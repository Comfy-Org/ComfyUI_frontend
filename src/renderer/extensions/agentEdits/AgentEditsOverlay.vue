<template>
  <Transition
    :css="isFinished && animates()"
    leave-active-class="transition-opacity duration-200 ease-out"
    leave-to-class="opacity-0"
  >
    <div
      v-if="view.highlight"
      class="pointer-events-none absolute inset-0 z-10 overflow-hidden"
      data-testid="agent-edits-overlay"
    >
      <AgentNodeOutline
        v-for="{ nodeId, rect } in view.highlight.outlines"
        :key="nodeId"
        :rect
        :scale="view.highlight.scale"
        :glow-id="glowIdOf(nodeId)"
      />
      <AgentCursor
        v-if="view.highlight.cursor?.tip"
        :agent="view.highlight.agent"
        :tip="view.highlight.cursor.tip"
        :crossing="view.highlight.cursor.crossing"
        :areas="view.highlight.openAreas"
      />
    </div>
  </Transition>

  <Teleport v-if="view.banner" to=".graph-canvas-panel">
    <div
      class="pointer-events-none absolute inset-x-2 bottom-8 flex justify-center"
    >
      <CanvasBanner
        data-testid="agent-edits-banner"
        role="status"
        size="sm"
        class="max-w-full"
      >
        <template #icon>
          <i
            :class="
              isFinished
                ? 'icon-[lucide--check] text-success'
                : 'icon-[lucide--loader-circle] text-muted-foreground motion-safe:animate-spin'
            "
            aria-hidden="true"
          />
        </template>
        <template #title>{{ title }}</template>
        <template #actions>
          <div class="flex shrink-0 items-center gap-1.5">
            <Button
              v-if="view.banner.count > 0"
              variant="secondary"
              size="sm"
              @click="goToEdits"
            >
              {{ t('agentEdits.view') }}
            </Button>
            <Button
              v-if="isFinished"
              variant="muted-textonly"
              size="icon-sm"
              class="size-6 rounded-sm"
              :aria-label="t('g.close')"
              @click="dismiss"
            >
              <i class="icon-[lucide--x]" aria-hidden="true" />
            </Button>
          </div>
        </template>
      </CanvasBanner>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import CanvasBanner from '@comfyorg/design-system/common/CanvasBanner'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import AgentCursor from './AgentCursor.vue'
import AgentNodeOutline from './AgentNodeOutline.vue'
import { useAgentHighlight } from './useAgentHighlight'

const { t } = useI18n()
const { view, animates, goToEdits, dismiss } = useAgentHighlight()

const isFinished = computed(() => view.value.banner?.phase === 'finished')
const title = computed(() => {
  const { banner } = view.value
  if (!banner) return ''
  const agent = banner.agent.name
  if (isFinished.value)
    return t('agentEdits.edited', { agent, count: banner.count }, banner.count)
  return {
    inView: t('agentEdits.editing', { agent }),
    offScreen: t('agentEdits.editingOffScreen', { agent }),
    outsideSubgraph: t('agentEdits.editingOutsideSubgraph', { agent }),
  }[banner.place]
})

function glowIdOf(nodeId: NodeId): number | undefined {
  const cursor = view.value.highlight?.cursor
  return animates() && cursor?.reached.has(nodeId) ? cursor.tripId : undefined
}
</script>
