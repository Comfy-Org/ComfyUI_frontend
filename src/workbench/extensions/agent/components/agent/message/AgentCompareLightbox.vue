<script setup lang="ts">
import { useElementSize } from '@vueuse/core'
import {
  DialogDescription,
  DialogRoot,
  DialogTitle,
  SliderRoot,
  SliderThumb,
  VisuallyHidden
} from 'reka-ui'
import { computed, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'
import DialogClose from '@comfyorg/design-system/dialog/DialogClose'
import DialogContent from '@comfyorg/design-system/dialog/DialogContent'
import DialogOverlay from '@comfyorg/design-system/dialog/DialogOverlay'
import DialogPortal from '@comfyorg/design-system/dialog/DialogPortal'
import { cn } from '@comfyorg/tailwind-utils'

import type { ComparePair } from '@/workbench/extensions/agent/types/comparePair'
import type { CompareView } from '@/workbench/extensions/agent/utils/compareViewport'
import {
  dividerInImage,
  fitScale,
  fittedView,
  imageToViewportPercent,
  panBy,
  viewportToImagePercent,
  zoomAt
} from '@/workbench/extensions/agent/utils/compareViewport'

const { afterUrl, beforeUrl, align, name } = defineProps<{
  afterUrl: string
  beforeUrl: string
  align: ComparePair['align']
  name: string
}>()

const open = defineModel<boolean>('open', { default: false })
const position = defineModel<number>('position', { default: 50 })
const emit = defineEmits<{ unavailable: []; inspected: [maxZoom: number] }>()

const { t } = useI18n()

const KEY_STEP = 5
const WHEEL_ZOOM_RATE = 0.002

const viewportEl = useTemplateRef<HTMLElement>('viewportEl')
const { width: viewportWidth, height: viewportHeight } =
  useElementSize(viewportEl)
const viewport = computed(() => ({
  width: viewportWidth.value,
  height: viewportHeight.value
}))

const natural = ref({ width: 0, height: 0 })
const view = ref<CompareView>({ zoom: 1, x: 0, y: 0 })
let maxZoom = 1

function setOpen(next: boolean): void {
  if (!next && open.value) emit('inspected', maxZoom)
  open.value = next
}

watch(
  [natural, viewport],
  () => {
    view.value =
      view.value.zoom === 1
        ? fittedView(natural.value, viewport.value)
        : panBy(view.value, { x: 0, y: 0 }, natural.value, viewport.value)
  },
  { deep: true }
)

function readNaturalSize(event: Event): void {
  const image = event.target
  if (!(image instanceof HTMLImageElement)) return
  if (image.naturalWidth > 0 && image.naturalHeight > 0) {
    natural.value = { width: image.naturalWidth, height: image.naturalHeight }
  }
}

const scale = computed(
  () => fitScale(natural.value, viewport.value) * view.value.zoom
)

const containerStyle = computed(() => ({
  width: `${natural.value.width}px`,
  height: `${natural.value.height}px`,
  transform: `translate(${view.value.x}px, ${view.value.y}px) scale(${scale.value})`,
  transformOrigin: '0 0'
}))

const fixedDivider = ref<number | null>(null)
const screenPosition = computed(
  () =>
    fixedDivider.value ??
    imageToViewportPercent(position.value, natural.value, viewport.value)
)

function moveDivider(percent: number): void {
  fixedDivider.value = percent
  position.value = viewportToImagePercent(
    percent,
    view.value,
    natural.value,
    viewport.value
  )
}

watch([view, natural, viewport], () => {
  if (
    !open.value ||
    fixedDivider.value === null ||
    natural.value.width <= 0 ||
    viewport.value.width <= 0
  )
    return
  position.value = viewportToImagePercent(
    screenPosition.value,
    view.value,
    natural.value,
    viewport.value
  )
})

watch(open, (isOpen) => {
  if (!isOpen) return
  maxZoom = 1
  view.value = fittedView(natural.value, viewport.value)
  fixedDivider.value = null
})

const beforeClip = computed(() => {
  const dividerX = (screenPosition.value / 100) * viewport.value.width
  const inside = dividerInImage(
    dividerX,
    view.value,
    natural.value,
    viewport.value
  )
  return { clipPath: `inset(0 ${natural.value.width - inside}px 0 0)` }
})

const sliderValue = computed({
  get: () => [screenPosition.value],
  set: ([value]) => {
    if (value !== undefined) moveDivider(value)
  }
})

function localPoint(event: { clientX: number; clientY: number }) {
  const rect = viewportEl.value?.getBoundingClientRect()
  return {
    x: event.clientX - (rect?.left ?? 0),
    y: event.clientY - (rect?.top ?? 0)
  }
}

function setGestureView(next: CompareView): void {
  if (natural.value.width <= 0 || viewport.value.width <= 0) return
  if (
    next.zoom !== view.value.zoom ||
    next.x !== view.value.x ||
    next.y !== view.value.y
  ) {
    fixedDivider.value = screenPosition.value
  }
  view.value = next
  maxZoom = Math.max(maxZoom, next.zoom)
}

function onWheel(event: WheelEvent): void {
  const zoom = view.value.zoom * Math.exp(-event.deltaY * WHEEL_ZOOM_RATE)
  setGestureView(
    zoomAt(view.value, zoom, localPoint(event), natural.value, viewport.value)
  )
}

const pointers = new Map<number, { x: number; y: number }>()

function pinchSpan(): { distance: number; mid: { x: number; y: number } } {
  const [a, b] = [...pointers.values()]
  return {
    distance: Math.hypot(a.x - b.x, a.y - b.y),
    mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
  }
}

function onPointerDown(event: PointerEvent): void {
  if (
    event.target instanceof Element &&
    event.target.closest('[role="slider"]')
  )
    return
  if (event.button !== 0) return
  pointers.set(event.pointerId, localPoint(event))
  viewportEl.value?.setPointerCapture(event.pointerId)
}

function onPointerMove(event: PointerEvent): void {
  const previous = pointers.get(event.pointerId)
  if (!previous) return
  const before = pointers.size === 2 ? pinchSpan() : null
  const next = localPoint(event)
  pointers.set(event.pointerId, next)
  if (before) {
    const after = pinchSpan()
    if (before.distance <= 0) return
    const zoomed = zoomAt(
      view.value,
      view.value.zoom * (after.distance / before.distance),
      before.mid,
      natural.value,
      viewport.value
    )
    setGestureView(
      panBy(
        zoomed,
        { x: after.mid.x - before.mid.x, y: after.mid.y - before.mid.y },
        natural.value,
        viewport.value
      )
    )
    return
  }
  setGestureView(
    panBy(
      view.value,
      { x: next.x - previous.x, y: next.y - previous.y },
      natural.value,
      viewport.value
    )
  )
}

function onPointerUp(event: PointerEvent): void {
  pointers.delete(event.pointerId)
}

function onThumbKeydown(event: KeyboardEvent): void {
  const direction =
    event.key === 'ArrowLeft' || event.key === 'ArrowDown'
      ? -1
      : event.key === 'ArrowRight' || event.key === 'ArrowUp'
        ? 1
        : 0
  if (direction === 0) return
  event.preventDefault()
  event.stopPropagation()
  moveDivider(
    Math.min(100, Math.max(0, screenPosition.value + direction * KEY_STEP))
  )
}
</script>

<template>
  <DialogRoot :open="open" @update:open="setOpen">
    <DialogPortal>
      <DialogOverlay class="bg-black/90" />
      <DialogContent
        surface="none"
        size="full"
        maximized
        data-testid="agent-compare-lightbox"
      >
        <VisuallyHidden>
          <DialogTitle>
            {{
              t(
                'agent.compare.lightboxTitle',
                { name },
                { escapeParameter: false }
              )
            }}
          </DialogTitle>
          <DialogDescription>
            {{ t('agent.compare.lightboxDescription') }}
          </DialogDescription>
        </VisuallyHidden>

        <div
          ref="viewportEl"
          data-testid="agent-compare-viewport"
          class="relative size-full cursor-grab touch-none overflow-hidden select-none active:cursor-grabbing"
          @wheel.prevent="onWheel"
          @pointerdown="onPointerDown"
          @pointermove="onPointerMove"
          @pointerup="onPointerUp"
          @pointercancel="onPointerUp"
          @lostpointercapture="onPointerUp"
        >
          <div
            data-testid="agent-compare-transform"
            class="absolute top-0 left-0"
            :style="containerStyle"
          >
            <img
              :src="afterUrl"
              :alt="name"
              data-testid="agent-compare-after"
              draggable="false"
              class="pointer-events-none absolute inset-0 size-full object-fill"
              @load="readNaturalSize"
              @error="emit('unavailable')"
            />
            <img
              :src="beforeUrl"
              alt=""
              data-testid="agent-compare-before"
              draggable="false"
              :class="
                cn(
                  'pointer-events-none absolute inset-0 size-full',
                  align === 'cover'
                    ? 'object-cover object-center'
                    : 'object-fill'
                )
              "
              :style="beforeClip"
              @error="emit('unavailable')"
            />
          </div>

          <SliderRoot
            v-model="sliderValue"
            :min="0"
            :max="100"
            :step="0.1"
            thumb-alignment="overflow"
            class="pointer-events-none absolute inset-0"
          >
            <SliderThumb
              :aria-label="
                t('agent.compare.divider', { name }, { escapeParameter: false })
              "
              :aria-valuetext="`${Math.round(screenPosition)}%`"
              class="pointer-events-auto top-0 bottom-0 flex w-8 cursor-ew-resize justify-center outline-none focus-visible:[&>span]:ring-2 focus-visible:[&>span]:ring-white"
              @keydown="onThumbKeydown"
            >
              <span
                aria-hidden="true"
                class="pointer-events-none h-full w-0.5 bg-white shadow-[0_0_2px_rgb(0_0_0/0.6)]"
              />
              <span
                aria-hidden="true"
                class="pointer-events-none absolute top-1/2 flex size-8 -translate-y-1/2 items-center justify-center rounded-full bg-white text-black shadow-md"
              >
                <i class="icon-[lucide--chevrons-left-right]" />
              </span>
            </SliderThumb>
          </SliderRoot>

          <span
            aria-hidden="true"
            class="pointer-events-none absolute bottom-4 left-4 rounded-sm bg-black/60 px-2 py-1 text-sm text-white"
          >
            {{ t('agent.compare.before') }}
          </span>
          <span
            aria-hidden="true"
            class="pointer-events-none absolute right-4 bottom-4 rounded-sm bg-black/60 px-2 py-1 text-sm text-white"
          >
            {{ t('agent.compare.after') }}
          </span>
        </div>

        <DialogClose>
          <Button
            variant="secondary"
            size="icon-lg"
            data-testid="agent-compare-close"
            class="absolute top-4 right-4 z-10 rounded-full"
            :aria-label="t('agent.close')"
          >
            <i aria-hidden="true" class="icon-[lucide--x] size-5" />
          </Button>
        </DialogClose>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>
