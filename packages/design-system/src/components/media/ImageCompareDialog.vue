<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import DialogClose from '@comfyorg/design-system/dialog/DialogClose'
import DialogContent from '@comfyorg/design-system/dialog/DialogContent'
import DialogOverlay from '@comfyorg/design-system/dialog/DialogOverlay'
import DialogPortal from '@comfyorg/design-system/dialog/DialogPortal'
import CompareDivider from '@comfyorg/design-system/media/CompareDivider'
import ZoomPane from '@comfyorg/design-system/media/ZoomPane'
import {
  fittedView,
  imageToViewportPercent,
  viewportToImagePercent,
} from '@comfyorg/shared-frontend-utils/imageViewport'
import {
  DialogDescription,
  DialogRoot,
  DialogTitle,
  VisuallyHidden,
} from 'reka-ui'
import { computed, ref, watch } from 'vue'

import CompareImageLayers from './CompareImageLayers.vue'

defineProps<{
  afterUrl: string
  beforeUrl: string
  align: 'exact' | 'cover'
  afterAlt: string
  title: string
  description: string
  dividerLabel: string
  beforeLabel: string
  afterLabel: string
  closeLabel: string
}>()

const open = defineModel<boolean>('open', { default: false })
const position = defineModel<number>('position', { default: 50 })
const emit = defineEmits<{
  unavailable: []
  inspected: [maxZoom: number]
  dragged: []
}>()

const natural = ref({ width: 0, height: 0 })
const viewport = ref({ width: 0, height: 0 })
const view = ref({ zoom: 1, x: 0, y: 0 })
let maxZoom = 1

function setOpen(next: boolean) {
  if (!next && open.value) emit('inspected', maxZoom)
  open.value = next
}

watch(
  () => view.value.zoom,
  (zoom) => {
    maxZoom = Math.max(maxZoom, zoom)
  },
  { flush: 'sync' },
)

const fixedDivider = ref<number | null>(null)
const fitted = computed(() => fittedView(natural.value, viewport.value))

const screenPosition = computed({
  get: () =>
    fixedDivider.value ??
    imageToViewportPercent(
      position.value,
      fitted.value,
      natural.value,
      viewport.value,
    ),
  set: (value) => {
    fixedDivider.value = value
    position.value = imagePosition.value
  },
})

const imagePosition = computed(() =>
  fixedDivider.value === null
    ? position.value
    : viewportToImagePercent(
        fixedDivider.value,
        view.value,
        natural.value,
        viewport.value,
      ),
)

function pinDivider() {
  fixedDivider.value = screenPosition.value
}

watch([view, natural, viewport], () => {
  if (open.value && fixedDivider.value !== null)
    position.value = imagePosition.value
})

watch(open, (isOpen) => {
  if (!isOpen) return
  maxZoom = 1
  view.value = fitted.value
  fixedDivider.value = null
})
</script>

<template>
  <DialogRoot :open="open" @update:open="setOpen">
    <DialogPortal>
      <DialogOverlay class="bg-black/90" />
      <DialogContent
        data-slot="image-compare-dialog"
        surface="none"
        size="full"
        maximized
        data-testid="agent-compare-lightbox"
      >
        <VisuallyHidden>
          <DialogTitle>{{ title }}</DialogTitle>
          <DialogDescription>{{ description }}</DialogDescription>
        </VisuallyHidden>

        <ZoomPane
          v-slot="{ style }"
          v-model:view="view"
          v-model:viewport="viewport"
          :natural
          data-testid="agent-compare-viewport"
          class="size-full"
          @navigate="pinDivider"
        >
          <CompareDivider
            v-slot="{ clipStyle }"
            v-model="screenPosition"
            :image-position="imagePosition"
            :label="dividerLabel"
            @dragged.once="emit('dragged')"
          >
            <div
              data-testid="agent-compare-transform"
              class="absolute top-0 left-0"
              :style
            >
              <CompareImageLayers
                :after-url
                :before-url
                :after-alt
                :align
                :clip-style
                @size="natural = $event"
                @unavailable="emit('unavailable')"
              />
            </div>
          </CompareDivider>

          <span
            aria-hidden="true"
            class="pointer-events-none absolute bottom-4 left-4 rounded-sm bg-black/60 px-2 py-1 text-sm text-white"
            >{{ beforeLabel }}</span
          >
          <span
            aria-hidden="true"
            class="pointer-events-none absolute right-4 bottom-4 rounded-sm bg-black/60 px-2 py-1 text-sm text-white"
            >{{ afterLabel }}</span
          >
        </ZoomPane>

        <DialogClose>
          <Button
            variant="secondary"
            size="icon-lg"
            data-testid="agent-compare-close"
            class="absolute top-4 right-4 z-10 rounded-full"
            :aria-label="closeLabel"
          >
            <i aria-hidden="true" class="icon-[lucide--x] size-5" />
          </Button>
        </DialogClose>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>
