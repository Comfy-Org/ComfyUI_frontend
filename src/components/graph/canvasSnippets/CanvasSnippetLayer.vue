<script setup lang="ts">
import {
  useElementBounding,
  useEventListener,
  useIntervalFn,
  usePreferredReducedMotion
} from '@vueuse/core'
import {
  computed,
  nextTick,
  onUnmounted,
  ref,
  useTemplateRef,
  watch
} from 'vue'
import { useI18n } from 'vue-i18n'

import { onCanvasFrame } from '@/lib/litegraph/src/canvas/canvasFrame'
import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { createBounds } from '@/lib/litegraph/src/litegraph'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { isLGraphNode } from '@/utils/litegraphUtil'
import type {
  CanvasSnippet,
  SnippetScreenBox
} from '@/workbench/extensions/agent/canvasSnippets/canvasSnippetStore'
import {
  badgeShows,
  useCanvasSnippetStore
} from '@/workbench/extensions/agent/canvasSnippets/canvasSnippetStore'
import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'

import CanvasSnippetAnchor from './CanvasSnippetAnchor.vue'
import CanvasSnippetBadge from './CanvasSnippetBadge.vue'
import CanvasSnippetCard from './CanvasSnippetCard.vue'
import CanvasSnippetSeed from './CanvasSnippetSeed.vue'
import type { ScreenBox, ScreenPoint } from './canvasSnippetGeometry'
import {
  aboveNeighbours,
  badgePoint,
  besideToolbox,
  cardPlacement,
  clusterBadges,
  groupScreenBox
} from './canvasSnippetGeometry'

const BADGE = 40
const CARD_GAP = 8
const CARD_WIDTH = 372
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
const CARD_MIN_HEIGHT = 140
const CANVAS_TOP_BAR = 104
const BADGE_LIFT = 12
const MORPH_MS = 220
const FADE_MS = 150
const MORPH_EASE = 'cubic-bezier(0.2, 0, 0, 1)'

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

function view() {
  const { scale, offset } = lg.ds
  return {
    scale,
    offset: [offset[0], offset[1]] as const,
    origin: { x: canvasLeft.value, y: canvasTop.value }
  }
}

const boundsOf = (snippet: CanvasSnippet) =>
  nodesFor(snippet.nodeIds).map((node) => node.boundingRect)

function anchorOf(snippet: CanvasSnippet): ScreenPoint | undefined {
  return badgePoint(boundsOf(snippet), view(), BADGE)
}

function nodesBox(snippet: CanvasSnippet): ScreenBox | undefined {
  return groupScreenBox(boundsOf(snippet), view())
}

function neighbourBoxes(snippet: CanvasSnippet): ScreenBox[] {
  const mine = new Set(snippet.nodeIds)
  return (lg.graph?.nodes ?? []).flatMap((node) =>
    mine.has(String(node.id))
      ? []
      : (groupScreenBox([node.boundingRect], view()) ?? [])
  )
}

function toolboxBox(): ScreenBox | undefined {
  const rect = document
    .querySelector('.selection-toolbox')
    ?.getBoundingClientRect()
  return rect?.width
    ? { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
    : undefined
}

const placed = computed(() => {
  void tick.value
  void store.openId
  const toolbox = toolboxBox()
  const selected = new Set(
    [...lg.selectedItems].flatMap((item) =>
      isLGraphNode(item) ? [String(item.id)] : []
    )
  )
  return store.snippets.flatMap((snippet) => {
    if (!badgeShows(snippet) && store.openId !== snippet.id) return []
    const corner = anchorOf(snippet)
    if (!corner) return []
    const isSelection =
      selected.size > 0 && snippet.nodeIds.every((id) => selected.has(id))
    const box = { ...corner, width: BADGE, height: BADGE }
    const beside = besideToolbox(box, isSelection ? toolbox : undefined)
    const point = aboveNeighbours(
      { ...beside, width: BADGE, height: BADGE },
      neighbourBoxes(snippet),
      BADGE_LIFT
    )
    const underToolbox =
      !isSelection && besideToolbox(box, toolbox, 0).x !== box.x
    if (underToolbox && store.openId !== snippet.id) return []
    return [{ snippet, point }]
  })
})

const mostUrgent = (snippets: readonly CanvasSnippet[]) =>
  STATUS_ORDER.find((status) => snippets.some((s) => s.status === status)) ??
  'done'

const badges = computed(() => {
  const shown = placed.value.filter((p) => p.snippet.id !== store.openId)
  const byId = new Map(shown.map((p) => [p.snippet.id, p.snippet]))
  const clustered =
    lg.ds.scale < CLUSTER_BELOW_SCALE && tick.value >= 0
      ? clusterBadges(
          shown.map(({ snippet, point }) => ({
            id: snippet.id,
            ...point
          })),
          CLUSTER_RADIUS
        )
      : shown.map(({ snippet, point }) => ({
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
  if (store.openId === snippet.id) return void close()
  store.open(snippet.id, badgeBox(snippet.id) ?? null)
}

function spotOf(id: string): SnippetScreenBox | undefined {
  const spot = placed.value.find((p) => p.snippet.id === id)
  return spot && { ...spot.point, width: BADGE, height: BADGE }
}

function badgeBox(id: string): SnippetScreenBox | undefined {
  const rect = document
    .querySelector(`[data-snippet-ids~="${id}"]`)
    ?.getBoundingClientRect()
  return (
    rect && { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
  )
}

const cardEl = useTemplateRef<HTMLElement>('cardEl')

const open = computed(() => {
  void tick.value
  const snippet = store.snippets.find((s) => s.id === store.openId)
  const point = snippet && placed.value.find((p) => p.snippet === snippet)
  const nodes = snippet && nodesBox(snippet)
  if (!snippet || !point || !nodes) return undefined
  const placement = cardPlacement(
    nodes,
    nodes.y - BADGE_LIFT,
    CARD_WIDTH,
    {
      x: canvasLeft.value,
      y: canvasTop.value + CANVAS_TOP_BAR,
      width: canvasWidth.value,
      height: canvasHeight.value - CANVAS_TOP_BAR
    },
    (canvasHeight.value - CANVAS_TOP_BAR) / 2,
    CARD_MIN_HEIGHT,
    CARD_GAP
  )
  return {
    snippet,
    ...placement,
    ...store.exchangeOf(snippet)
  }
})

watch(
  () => store.openId,
  async (id) => {
    if (!id) return
    await nextTick()
    const pan = open.value?.pan ?? 0
    if (!pan) return
    lg.ds.offset[1] += pan / lg.ds.scale
    lg.setDirty(true, true)
  }
)

watch(
  () => open.value?.snippet.status,
  () => {
    if (open.value) store.markRead(open.value.snippet.id)
  }
)

const reducedMotion = usePreferredReducedMotion()
let closing = false

function between(
  from: SnippetScreenBox,
  to: DOMRect
): { transform: string; opacity: number } {
  const x = from.x - to.x
  const y = from.y - to.y
  return {
    transform: `translate(${x}px, ${y}px) scale(${from.width / to.width}, ${from.height / to.height})`,
    opacity: 0
  }
}

function morph(
  el: HTMLElement,
  keyframes: Keyframe[],
  duration: number
): Animation {
  el.style.transformOrigin = 'top left'
  return el.animate(keyframes, { duration, easing: MORPH_EASE })
}

watch(
  () => store.openId,
  async (id) => {
    if (!id) return
    await nextTick()
    const el = cardEl.value
    if (!el) return
    if (store.focusReply)
      el.querySelector<HTMLElement>('[contenteditable="true"]')?.focus()
    const from = store.openFrom ?? badgeBox(id)
    if (reducedMotion.value === 'reduce' || !from) {
      morph(el, [{ opacity: 0 }, { opacity: 1 }], FADE_MS)
      return
    }
    const to = el.getBoundingClientRect()
    morph(
      el,
      from.width >= CARD_WIDTH / 2
        ? [{ clipPath: revealFrom(from, to) }, { clipPath: revealFrom(to, to) }]
        : [between(from, to), { transform: 'none', opacity: 1 }],
      MORPH_MS
    )
  },
  { flush: 'post' }
)

function revealFrom(from: SnippetScreenBox, card: DOMRect): string {
  const top = Math.max(0, from.y - card.y)
  const right = Math.max(0, card.right - (from.x + from.width))
  const bottom = Math.max(0, card.bottom - (from.y + from.height))
  const left = Math.max(0, from.x - card.x)
  return `inset(${top}px ${right}px ${bottom}px ${left}px round 12px)`
}

function close(): void {
  const id = store.openId
  const el = cardEl.value
  if (!id || closing) return
  const into = spotOf(id)
  if (!el) return store.shut()
  closing = true
  const done = () => {
    closing = false
    if (store.openId === id) store.shut()
  }
  const animation =
    reducedMotion.value === 'reduce' || !into
      ? morph(el, [{ opacity: 1 }, { opacity: 0 }], FADE_MS)
      : morph(
          el,
          [
            { transform: 'none', opacity: 1 },
            between(into, el.getBoundingClientRect())
          ],
          MORPH_MS
        )
  animation.onfinish = done
  animation.oncancel = done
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

const editDraft = ref('')

function editQueued(id: string): void {
  editDraft.value = store.editQueued(id)
}

async function openInChat(snippet: CanvasSnippet): Promise<void> {
  store.shut()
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
        :data-snippet-ids="badge.ids.join(' ')"
        :expanded="badge.ids.length === 1 && store.openId === badge.ids[0]"
        @open="onBadge(badge.snippets)"
      />
    </CanvasSnippetAnchor>

    <CanvasSnippetSeed />
  </div>
  <div
    data-testid="canvas-snippet-card-layer"
    class="pointer-events-none fixed inset-0 z-50 overflow-hidden"
  >
    <CanvasSnippetAnchor v-if="open" :x="open.x" :y="open.y">
      <div ref="cardEl" class="-translate-y-full">
        <CanvasSnippetCard
          :snippet="open.snippet"
          :max-height="open.maxHeight"
          :question="open.question"
          :edit-draft="editDraft"
          :reply="open.reply"
          @edit-draft-taken="editDraft = ''"
          @close="close"
          @open-in-chat="openInChat(open.snippet)"
          @follow-up="(text) => open && store.followUp(open.snippet.id, text)"
          @answer="(askId, optionId) => store.answer(askId, [optionId])"
          @remove="store.removeQueued(open.snippet.id)"
          @edit="editQueued(open.snippet.id)"
        />
      </div>
    </CanvasSnippetAnchor>
  </div>
</template>
