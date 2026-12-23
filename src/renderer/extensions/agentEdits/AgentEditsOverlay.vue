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
      <AgentNodeOutlines
        :outlines="view.highlight.outlines"
        :origin="view.highlight.origin"
        :scale="view.highlight.outlineScale"
        :stretch="view.highlight.outlineStretch"
        :glow-id-of
      />
      <Transition
        :css="animates()"
        leave-active-class="transition-opacity duration-150 ease-out"
        leave-to-class="opacity-0"
      >
        <AgentCursor
          v-if="view.highlight.cursor?.tip"
          :agent="view.highlight.agent"
          :tip="view.highlight.cursor.tip"
          :crossing="view.highlight.cursor.crossing"
          :areas="view.highlight.openAreas"
        />
      </Transition>
    </div>
  </Transition>

  <Teleport v-if="hasRun" to=".graph-canvas-panel">
    <p class="sr-only" role="status" data-testid="agent-edits-announcement">
      {{ announcement }}
    </p>
    <Transition
      :css="animates()"
      leave-active-class="transition-opacity duration-200 ease-out"
      leave-to-class="opacity-0"
    >
      <AgentEditsBanner
        v-if="view.banner"
        :title
        :banner="view.banner"
        @view="goToEdits"
        @dismiss="dismiss"
      />
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import AgentCursor from './AgentCursor.vue'
import AgentEditsBanner from './AgentEditsBanner.vue'
import AgentNodeOutlines from './AgentNodeOutlines.vue'
import { useAgentHighlight } from './useAgentHighlight'

const { t } = useI18n()
const { view, hasRun, animates, goToEdits, dismiss } = useAgentHighlight()

const isFinished = computed(() => view.value.banner?.status === 'finished')
const title = computed(() => {
  const { banner } = view.value
  if (!banner) return ''
  const { status, count } = banner
  const agent = banner.agent.name
  return {
    offScreen: t('agentEdits.editingOffScreen', { agent }),
    outsideSubgraph: t('agentEdits.editingOutsideSubgraph', { agent }),
    finished: t('agentEdits.edited', { agent, count }, count),
  }[status]
})

/** Keeps its text while the banner is away, so a banner that returns with the same message is not read out again. */
const announcement = ref('')
watch([title, hasRun], ([title, hasRun]) => {
  if (title || !hasRun) announcement.value = title
})

function glowIdOf(nodeId: NodeId): number | undefined {
  const cursor = view.value.highlight?.cursor
  return animates() && cursor?.reached.has(nodeId) ? cursor.tripId : undefined
}
</script>
