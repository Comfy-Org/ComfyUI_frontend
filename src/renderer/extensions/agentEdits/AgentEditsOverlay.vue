<template>
  <div
    v-if="view.ring || view.pointer"
    class="pointer-events-none absolute inset-0 z-10 overflow-hidden"
    data-testid="agent-edits-overlay"
  >
    <div
      v-if="view.ring"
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

    <Button
      v-if="view.pointer"
      variant="secondary"
      size="md"
      :class="
        cn(
          'pointer-events-auto absolute max-w-65 gap-1.5 border border-border shadow-md',
          EDGE[view.pointer.side].anchor,
        )
      "
      :style="{ left: `${view.pointer.x}px`, top: `${view.pointer.y}px` }"
      data-testid="agent-edit-pointer"
      @click="goToPointedNode"
    >
      <i
        :class="
          cn(
            EDGE[view.pointer.side].arrow,
            'size-3.5 shrink-0',
            view.pointer.side !== 'left' && 'order-last',
          )
        "
        aria-hidden="true"
      />
      <i
        :class="cn(view.pointer.agent.icon, 'size-3.5 shrink-0')"
        aria-hidden="true"
      />
      <span class="truncate">
        {{
          t(
            'agentEdits.edited',
            {
              agent: view.pointer.agent.name,
              node: view.pointer.nodeTitle,
              count: view.pointer.count,
            },
            view.pointer.count,
          )
        }}
      </span>
    </Button>
  </div>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import Tag from '@comfyorg/design-system/chip/Tag'
import { cn } from '@comfyorg/tailwind-utils'
import { useI18n } from 'vue-i18n'

import type { EdgeSide, ScreenRect } from './agentEditGeometry'
import { useAgentEditHighlight } from './useAgentEditHighlight'

const RING_GAP = 4
const NODE_RADIUS = 12
const BADGE_MIN_SCALE = 0.5
const EDGE: Record<EdgeSide, { anchor: string; arrow: string }> = {
  right: {
    anchor: '-translate-x-full -translate-y-1/2',
    arrow: 'icon-[lucide--arrow-right]',
  },
  left: { anchor: '-translate-y-1/2', arrow: 'icon-[lucide--arrow-left]' },
  top: { anchor: '-translate-x-1/2', arrow: 'icon-[lucide--arrow-up]' },
  bottom: {
    anchor: '-translate-x-1/2 -translate-y-full',
    arrow: 'icon-[lucide--arrow-down]',
  },
}

const { t } = useI18n()
const { view, goToPointedNode } = useAgentEditHighlight()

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
