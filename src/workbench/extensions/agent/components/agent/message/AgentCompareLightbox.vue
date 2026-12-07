<script setup lang="ts">
import {
  DialogDescription,
  DialogRoot,
  DialogTitle,
  VisuallyHidden
} from 'reka-ui'
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'
import DialogClose from '@comfyorg/design-system/dialog/DialogClose'
import DialogContent from '@comfyorg/design-system/dialog/DialogContent'
import DialogOverlay from '@comfyorg/design-system/dialog/DialogOverlay'
import DialogPortal from '@comfyorg/design-system/dialog/DialogPortal'
import CompareDivider from '@comfyorg/design-system/media/CompareDivider'
import ZoomPane from '@comfyorg/design-system/media/ZoomPane'
import type { ImageView } from '@comfyorg/shared-frontend-utils/imageViewport'
import {
  fittedView,
  imageToViewportPercent,
  viewportToImagePercent
} from '@comfyorg/shared-frontend-utils/imageViewport'
import { cn } from '@comfyorg/tailwind-utils'

import type { ComparePair } from '@/workbench/extensions/agent/types/comparePair'

const { afterUrl, beforeUrl, align, name } = defineProps<{
  afterUrl: string
  beforeUrl: string
  align: ComparePair['align']
  name: string
}>()

const open = defineModel<boolean>('open', { default: false })
const position = defineModel<number>('position', { default: 50 })
const emit = defineEmits<{ unavailable: [] }>()
const { t } = useI18n()

const natural = ref({ width: 0, height: 0 })
const viewport = ref({ width: 0, height: 0 })
const view = ref<ImageView>({ zoom: 1, x: 0, y: 0 })
const fixedDivider = ref<number | null>(null)
const fitted = computed(() => fittedView(natural.value, viewport.value))

const screenPosition = computed({
  get: () =>
    fixedDivider.value ??
    imageToViewportPercent(
      position.value,
      fitted.value,
      natural.value,
      viewport.value
    ),
  set: (value) => {
    fixedDivider.value = value
    position.value = imagePosition.value
  }
})

const imagePosition = computed(() =>
  fixedDivider.value === null
    ? position.value
    : viewportToImagePercent(
        fixedDivider.value,
        view.value,
        natural.value,
        viewport.value
      )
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
  view.value = fitted.value
  fixedDivider.value = null
})

function readNaturalSize(event: Event) {
  const image = event.target
  if (
    image instanceof HTMLImageElement &&
    image.naturalWidth &&
    image.naturalHeight
  ) {
    natural.value = { width: image.naturalWidth, height: image.naturalHeight }
  }
}
</script>

<template>
  <DialogRoot v-model:open="open">
    <DialogPortal>
      <DialogOverlay class="bg-black/90" />
      <DialogContent
        surface="none"
        size="full"
        maximized
        data-testid="agent-compare-lightbox"
      >
        <VisuallyHidden>
          <DialogTitle>{{
            t(
              'agent.compare.lightboxTitle',
              { name },
              { escapeParameter: false }
            )
          }}</DialogTitle>
          <DialogDescription>{{
            t('agent.compare.lightboxDescription')
          }}</DialogDescription>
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
            :label="
              t('agent.compare.divider', { name }, { escapeParameter: false })
            "
          >
            <div
              data-testid="agent-compare-transform"
              class="absolute top-0 left-0"
              :style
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
                :style="clipStyle"
                @error="emit('unavailable')"
              />
            </div>
          </CompareDivider>

          <span
            aria-hidden="true"
            class="pointer-events-none absolute bottom-4 left-4 rounded-sm bg-black/60 px-2 py-1 text-sm text-white"
            >{{ t('agent.compare.before') }}</span
          >
          <span
            aria-hidden="true"
            class="pointer-events-none absolute right-4 bottom-4 rounded-sm bg-black/60 px-2 py-1 text-sm text-white"
            >{{ t('agent.compare.after') }}</span
          >
        </ZoomPane>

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
