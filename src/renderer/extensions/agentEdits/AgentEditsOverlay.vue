<template>
  <div :key="view.workflowId ?? undefined" class="contents">
    <Transition
      :css="view.endsWithFade && animates()"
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
  </div>

  <p class="sr-only" role="status" data-testid="agent-edits-announcement">
    {{ announcement }}
  </p>

  <Teleport defer to=".graph-canvas-panel">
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
        @focus-lost="focusCanvas"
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
const {
  view,
  hasRun,
  turnKey,
  turnEdits,
  workingAgent,
  animates,
  goToEdits,
  focusCanvas,
  dismiss,
} = useAgentHighlight()

const isFinished = computed(() => view.value.banner?.status === 'finished')
const title = computed(() => {
  const { banner } = view.value
  if (!banner) return ''
  const { status, count, removedCount } = banner
  const agent = banner.agent.name
  return {
    offScreen: t('agentEdits.editingOffScreen', { agent }),
    outsideSubgraph: t('agentEdits.editingOutsideSubgraph', { agent }),
    finished:
      count > 0
        ? t('agentEdits.edited', { agent, count }, count)
        : t('agentEdits.removed', { agent, count: removedCount }, removedCount),
  }[status]
})

const announcement = ref('')
const announcedThisTurn = new Set<string>()
const summedUpEdits = new WeakSet<object>()
function forgetAnnouncements(): void {
  announcedThisTurn.clear()
  announcement.value = ''
}
function nextMessage(): string {
  if (title.value) return title.value
  return workingAgent.value && !announcement.value
    ? t('agentEdits.editing', { agent: workingAgent.value })
    : ''
}
function isNews(message: string): boolean {
  if (!isFinished.value) return !announcedThisTurn.has(message)
  return turnEdits.value !== null && !summedUpEdits.has(turnEdits.value)
}
function announceOncePerTurn(): void {
  if (!hasRun.value) {
    announcement.value = ''
    return
  }
  const message = nextMessage()
  if (!message || !isNews(message)) return
  announcedThisTurn.add(message)
  if (isFinished.value && turnEdits.value) summedUpEdits.add(turnEdits.value)
  announcement.value = message
}
watch(turnKey, forgetAnnouncements)
watch([title, hasRun, workingAgent, turnKey], announceOncePerTurn, {
  immediate: true,
})

function glowIdOf(nodeId: NodeId): number | undefined {
  const cursor = view.value.highlight?.cursor
  return animates() && cursor?.reached.has(nodeId) ? cursor.tripId : undefined
}
</script>
