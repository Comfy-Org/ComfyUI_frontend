<template>
  <div
    v-if="view.highlight"
    class="pointer-events-none absolute inset-0 z-10 overflow-hidden"
    data-testid="agent-edits-overlay"
  >
    <div
      v-for="{ nodeId, rect } in view.highlight.outlines"
      :key="nodeId"
      class="absolute border-2 border-foreground/40"
      :style="outlineStyle(rect, view.highlight.scale)"
      data-testid="agent-highlight-outline"
    />
    <Tag
      v-if="view.highlight.badge && view.highlight.scale >= BADGE_MIN_SCALE"
      shape="rounded"
      :label="view.highlight.agent.name"
      class="absolute w-max max-w-none"
      :style="badgeStyle(view.highlight.badge)"
      data-testid="agent-edit-badge"
    >
      <template #icon>
        <i
          :class="cn(view.highlight.agent.icon, 'size-3.5 shrink-0')"
          aria-hidden="true"
        />
      </template>
    </Tag>
  </div>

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
import Tag from '@comfyorg/design-system/chip/Tag'
import CanvasBanner from '@comfyorg/design-system/common/CanvasBanner'
import { cn } from '@comfyorg/tailwind-utils'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import type { ScreenRect } from './agentEditGeometry'
import { useAgentHighlight } from './useAgentHighlight'

const OUTLINE_GAP = 4
const BADGE_GAP = 6
const NODE_RADIUS = 12
const BADGE_MIN_SCALE = 0.5

const { t } = useI18n()
const { view, goToEdits, dismiss } = useAgentHighlight()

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

function outlineStyle(rect: ScreenRect, scale: number) {
  return {
    left: `${rect.x - OUTLINE_GAP}px`,
    top: `${rect.y - OUTLINE_GAP}px`,
    width: `${rect.width + OUTLINE_GAP * 2}px`,
    height: `${rect.height + OUTLINE_GAP * 2}px`,
    borderRadius: `${NODE_RADIUS * scale + OUTLINE_GAP}px`,
  }
}

/** Above the node's top-left corner, moved only as far as it takes to stay in the visible area. */
function badgeStyle({
  rect,
  visible,
}: {
  rect: ScreenRect
  visible: ScreenRect
}) {
  const left = Math.max(rect.x - OUTLINE_GAP, visible.x)
  const bottom = rect.y - OUTLINE_GAP - BADGE_GAP
  const roomRight = visible.x + visible.width - left
  return {
    left: `${left}px`,
    top: `${bottom}px`,
    transform: `translate(min(0px, calc(${roomRight}px - 100%)), max(-100%, ${visible.y - bottom}px))`,
  }
}
</script>
