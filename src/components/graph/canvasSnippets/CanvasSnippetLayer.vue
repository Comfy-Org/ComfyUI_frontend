<script setup lang="ts">
import {
  useElementBounding,
  useEventListener,
  useElementSize,
  useIntervalFn
} from '@vueuse/core'
import { computed, onUnmounted, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { onCanvasFrame } from '@/lib/litegraph/src/canvas/canvasFrame'
import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { createBounds } from '@/lib/litegraph/src/litegraph'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import type { CanvasSnippet } from '@/workbench/extensions/agent/canvasSnippets/canvasSnippetStore'
import {
  badgeShows,
  useCanvasSnippetStore
} from '@/workbench/extensions/agent/canvasSnippets/canvasSnippetStore'
import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'

import CanvasSnippetAnchor from './CanvasSnippetAnchor.vue'
import CanvasSnippetBadge from './CanvasSnippetBadge.vue'
import CanvasSnippetCard from './CanvasSnippetCard.vue'
import CanvasSnippetSeed from './CanvasSnippetSeed.vue'
import type { ScreenPoint } from './canvasSnippetGeometry'
import { badgePoint, clusterBadges, placeCard } from './canvasSnippetGeometry'

const BADGE = 32
const CARD_GAP = 8
const CARD_WIDTH = 320
const CLUSTER_BELOW_SCALE = 0.5
const CLUSTER_RADIUS = 36
const READ_POLL_MS = 400
const READ_MARGIN = 24
const FIND_RETRY_MS = 16
const PANEL_SETTLE_MS = 250
const STATUS_ORDER = [
  'needsYou',
  'failed',
  'working',
  'queued',
  'done'
] as const
const CARD_HEIGHT_GUESS = 220
const CANVAS_TOP_BAR = 56

const { t } = useI18n()
const store = useCanvasSnippetStore()
const panel = useAgentPanelStore()
const lg = useCanvasStore().getCanvas()
const {
  left: canvasLeft,
  top: canvasTop,
  width: canvasWidth,
  height: canvasHeight
} = useElementBounding(lg.canvas)

const tick = ref(0)
onUnmounted(onCanvasFrame(lg, 'present', () => tick.value++))

function nodesFor(ids: readonly string[]): LGraphNode[] {
  const nodes = lg.graph?.nodes ?? []
  return ids.flatMap((id) => nodes.find((node) => String(node.id) === id) ?? [])
}

function anchorOf(snippet: CanvasSnippet): ScreenPoint | undefined {
  const { scale, offset } = lg.ds
  return badgePoint(
    nodesFor(snippet.nodeIds).map((node) => node.boundingRect),
    {
      scale,
      offset: [offset[0], offset[1]],
      origin: { x: canvasLeft.value, y: canvasTop.value }
    },
    BADGE
  )
}

const placed = computed(() => {
  void tick.value
  return store.snippets.flatMap((snippet) => {
    if (!badgeShows(snippet) && store.openId !== snippet.id) return []
    const point = anchorOf(snippet)
    return point ? [{ snippet, point }] : []
  })
})

const mostUrgent = (snippets: readonly CanvasSnippet[]) =>
  STATUS_ORDER.find((status) => snippets.some((s) => s.status === status)) ??
  'done'

const badges = computed(() => {
  const byId = new Map(placed.value.map((p) => [p.snippet.id, p.snippet]))
  const clustered =
    lg.ds.scale < CLUSTER_BELOW_SCALE && tick.value >= 0
      ? clusterBadges(
          placed.value.map(({ snippet, point }) => ({
            id: snippet.id,
            ...point
          })),
          CLUSTER_RADIUS
        )
      : placed.value.map(({ snippet, point }) => ({
          ids: [snippet.id],
          ...point
        }))
  return clustered.map((cluster) => {
    const snippets = cluster.ids.flatMap((id) => byId.get(id) ?? [])
    return { ...cluster, snippets, status: mostUrgent(snippets) }
  })
})

function badgeLabel(snippets: readonly CanvasSnippet[]): string {
  if (snippets.length > 1)
    return t('agent.canvasSnippets.cluster', { count: snippets.length })
  const [snippet] = snippets
  return t('agent.canvasSnippets.badge', {
    nodes: snippet.nodeTitles.join(', '),
    status: t(`agent.canvasSnippets.status.${snippet.status}`)
  })
}

function onBadge(snippets: readonly CanvasSnippet[]): void {
  if (snippets.length > 1) {
    const bounds = createBounds(
      nodesFor(snippets.flatMap((snippet) => snippet.nodeIds))
    )
    if (bounds) lg.animateToBounds(bounds)
    return
  }
  const [snippet] = snippets
  store.openId = store.openId === snippet.id ? null : snippet.id
}

const cardEl = useTemplateRef<HTMLElement>('cardEl')
const { height: cardHeight } = useElementSize(cardEl)

const open = computed(() => {
  const snippet = store.snippets.find((s) => s.id === store.openId)
  const point = snippet && placed.value.find((p) => p.snippet === snippet)
  if (!snippet || !point) return undefined
  const box = (at: ScreenPoint) => ({ ...at, width: BADGE, height: BADGE })
  const others = badges.value
    .filter((badge) => !badge.ids.includes(snippet.id))
    .map(box)
  const at = placeCard(
    box(point.point),
    { width: CARD_WIDTH, height: cardHeight.value || CARD_HEIGHT_GUESS },
    {
      x: canvasLeft.value,
      y: canvasTop.value + CANVAS_TOP_BAR,
      width: canvasWidth.value,
      height: canvasHeight.value - CANVAS_TOP_BAR
    },
    others,
    CARD_GAP
  )
  return { snippet, ...at, ...store.exchangeOf(snippet) }
})

watch(
  () => store.openId,
  (id) => {
    if (id) store.markRead(id)
  }
)
watch(
  () => open.value?.snippet.status,
  () => {
    if (open.value) store.markRead(open.value.snippet.id)
  }
)

function close(): void {
  store.openId = null
}

useEventListener(
  window,
  'pointerdown',
  (event: PointerEvent) => {
    const target = event.target
    if (
      store.openId &&
      target instanceof Element &&
      !target.closest(
        '[data-testid="canvas-snippet-card"], [data-testid="canvas-snippet-badge"]'
      )
    )
      close()
  },
  true
)

function chatScroll(): HTMLElement | null {
  return document.querySelector('[data-testid="agent-conversation-scroll"]')
}

function turnElement(turnId: string): HTMLElement | null {
  return (
    chatScroll()?.querySelector<HTMLElement>(`[data-turn-id="${turnId}"]`) ??
    null
  )
}

function shownInPanel(turnId: string): boolean {
  const scroll = chatScroll()
  const el = turnElement(turnId)
  if (!panel.isVisible || !scroll || !el) return false
  const view = scroll.getBoundingClientRect()
  const box = el.getBoundingClientRect()
  return (
    box.bottom > view.top + READ_MARGIN && box.top < view.bottom - READ_MARGIN
  )
}

useIntervalFn(() => {
  for (const snippet of store.snippets)
    if (badgeShows(snippet) && shownInPanel(snippet.replyTurnId))
      store.markRead(snippet.id)
}, READ_POLL_MS)

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function openInChat(snippet: CanvasSnippet): Promise<void> {
  close()
  store.markRead(snippet.id)
  const wasShown = panel.isVisible
  panel.view = { screen: 'chat' }
  panel.open('selection_toolbox')
  for (let tries = 0; tries < 30 && !turnElement(snippet.userTurnId); tries++)
    await pause(FIND_RETRY_MS)
  if (!wasShown) await pause(PANEL_SETTLE_MS)
  turnElement(snippet.userTurnId)?.scrollIntoView({
    block: 'center',
    behavior: wasShown ? 'smooth' : 'instant'
  })
  store.highlight(snippet)
}
</script>

<template>
  <div
    data-testid="canvas-snippet-layer"
    class="pointer-events-none fixed inset-0 z-30 overflow-hidden"
  >
    <CanvasSnippetAnchor
      v-for="badge in badges"
      :key="badge.ids.join()"
      :x="badge.x"
      :y="badge.y"
    >
      <CanvasSnippetBadge
        :status="badge.status"
        :count="badge.snippets.length"
        :label="badgeLabel(badge.snippets)"
        :expanded="badge.ids.length === 1 && store.openId === badge.ids[0]"
        @open="onBadge(badge.snippets)"
      />
    </CanvasSnippetAnchor>

    <CanvasSnippetAnchor v-if="open" :x="open.x" :y="open.y">
      <div ref="cardEl">
        <CanvasSnippetCard
          :snippet="open.snippet"
          :question="open.question"
          :reply="open.reply"
          @close="close"
          @open-in-chat="openInChat(open.snippet)"
          @follow-up="(text) => open && store.followUp(open.snippet.id, text)"
          @answer="(askId, optionId) => store.answer(askId, [optionId])"
          @remove="store.removeQueued(open.snippet.id)"
        />
      </div>
    </CanvasSnippetAnchor>
    <CanvasSnippetSeed />
  </div>
</template>
