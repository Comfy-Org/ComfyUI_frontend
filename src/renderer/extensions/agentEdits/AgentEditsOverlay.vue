<template>
  <div
    v-if="view.ring"
    class="pointer-events-none absolute inset-0 z-10 overflow-hidden"
    data-testid="agent-edits-overlay"
  >
    <div
      class="absolute border-2 border-foreground/40"
      :style="ringStyle(view.ring)"
      data-testid="agent-edit-ring"
    >
      <Tag
        v-if="view.ring.scale >= BADGE_MIN_SCALE"
        shape="rounded"
        :label="view.ring.agent.name"
        class="absolute bottom-full left-0 mb-1.5"
        data-testid="agent-edit-badge"
      >
        <template #icon>
          <i
            :class="cn(view.ring.agent.icon, 'size-3.5 shrink-0')"
            aria-hidden="true"
          />
        </template>
      </Tag>
    </div>
  </div>

  <Teleport v-if="view.banner" to=".graph-canvas-panel">
    <div
      class="pointer-events-none absolute inset-x-2 bottom-8 flex justify-center"
    >
      <CanvasBanner
        data-testid="agent-edits-banner"
        role="status"
        :accent="isFinished ? 'border-l-success' : 'border-l-foreground'"
        class="max-w-full flex-wrap gap-3"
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
        <template v-if="!isFinished" #description>
          {{ t('agent.editWhileWorking') }}
        </template>
        <template #actions>
          <div class="flex min-w-0 items-center gap-1">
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
              size="icon"
              class="shrink-0"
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
import Tag from '@comfyorg/design-system/chip/Tag'
import CanvasBanner from '@comfyorg/design-system/common/CanvasBanner'
import { cn } from '@comfyorg/tailwind-utils'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import type { ScreenRect } from './agentEditGeometry'
import { useAgentEditHighlight } from './useAgentEditHighlight'

const RING_GAP = 4
const NODE_RADIUS = 12
const BADGE_MIN_SCALE = 0.5

const { t } = useI18n()
const { view, goToEdits, dismiss } = useAgentEditHighlight()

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

function ringStyle({ rect, scale }: { rect: ScreenRect; scale: number }) {
  return {
    left: `${rect.x - RING_GAP}px`,
    top: `${rect.y - RING_GAP}px`,
    width: `${rect.width + RING_GAP * 2}px`,
    height: `${rect.height + RING_GAP * 2}px`,
    borderRadius: `${NODE_RADIUS * scale + RING_GAP}px`,
  }
}
</script>
