<template>
  <div class="flex flex-col">
    <Button
      :tooltip="$t('load3d.showGrid')"
      tooltip-side="right"
      variant="textonly"
      size="icon"
      :class="cn('rounded-full', showGrid && 'ring-2 ring-white/50')"
      :aria-label="$t('load3d.showGrid')"
      @click="toggleGrid"
    >
      <i class="icon-[lucide--table] size-4.5 text-foreground" />
    </Button>

    <template v-if="!hdriActive">
      <div v-if="!hasBackgroundImage">
        <Button
          :tooltip="$t('load3d.backgroundColor')"
          tooltip-side="right"
          variant="textonly"
          size="icon"
          class="rounded-full"
          :aria-label="$t('load3d.backgroundColor')"
          @click="openColorPicker"
        >
          <i class="icon-[lucide--palette] size-4.5 text-foreground" />
          <input
            ref="colorPickerRef"
            type="color"
            :value="backgroundColor"
            class="pointer-events-none absolute m-0 size-0 p-0 opacity-0"
            @input="
              updateBackgroundColor(($event.target as HTMLInputElement).value)
            "
          />
        </Button>
      </div>

      <div v-if="showBackgroundImage && !hasBackgroundImage">
        <Button
          :tooltip="$t('load3d.uploadBackgroundImage')"
          tooltip-side="right"
          variant="textonly"
          size="icon"
          class="rounded-full"
          :aria-label="$t('load3d.uploadBackgroundImage')"
          @click="openImagePicker"
        >
          <i class="icon-[lucide--image] size-4.5 text-foreground" />
          <input
            ref="imagePickerRef"
            type="file"
            accept="image/*"
            class="pointer-events-none absolute m-0 size-0 p-0 opacity-0"
            @change="uploadBackgroundImage"
          />
        </Button>
      </div>
    </template>

    <div v-if="showBackgroundImage && hasBackgroundImage">
      <Button
        :tooltip="$t('load3d.panoramaMode')"
        tooltip-side="right"
        variant="textonly"
        size="icon"
        :class="
          cn(
            'rounded-full',
            backgroundRenderMode === 'panorama' && 'ring-2 ring-white/50',
          )
        "
        :aria-label="$t('load3d.panoramaMode')"
        @click="toggleBackgroundRenderMode"
      >
        <i class="icon-[lucide--globe] size-4.5 text-foreground" />
      </Button>
    </div>

    <PopupSlider
      v-if="
        showBackgroundImage &&
        hasBackgroundImage &&
        backgroundRenderMode === 'panorama'
      "
      v-model="fov"
      :tooltip-text="$t('load3d.fov')"
    />

    <div v-if="showBackgroundImage && hasBackgroundImage">
      <Button
        :tooltip="$t('load3d.removeBackgroundImage')"
        tooltip-side="right"
        variant="textonly"
        size="icon"
        class="rounded-full"
        :aria-label="$t('load3d.removeBackgroundImage')"
        @click="removeBackgroundImage"
      >
        <i class="icon-[lucide--x] size-4.5 text-foreground" />
      </Button>
    </div>
  </div>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import { cn } from '@comfyorg/tailwind-utils'
import type { BackgroundRenderModeType } from '@comfyorg/viewport3d/load3d/interfaces'
import { computed, ref } from 'vue'

import PopupSlider from '@/extensions/core/load3d/components/controls/PopupSlider.vue'

const { hdriActive = false, showBackgroundImage = true } = defineProps<{
  hdriActive?: boolean
  showBackgroundImage?: boolean
}>()

const emit = defineEmits<{
  (e: 'updateBackgroundImage', file: File | null): void
}>()

const showGrid = defineModel<boolean>('showGrid')
const backgroundColor = defineModel<string>('backgroundColor')
const backgroundImage = defineModel<string>('backgroundImage')
const backgroundRenderMode = defineModel<BackgroundRenderModeType>(
  'backgroundRenderMode',
  { default: 'tiled' },
)
const fov = defineModel<number>('fov')
const hasBackgroundImage = computed(
  () => backgroundImage.value && backgroundImage.value !== '',
)

const colorPickerRef = ref<HTMLInputElement | null>(null)
const imagePickerRef = ref<HTMLInputElement | null>(null)

const toggleGrid = () => {
  showGrid.value = !showGrid.value
}

const updateBackgroundColor = (color: string) => {
  backgroundColor.value = color
}

const openColorPicker = () => {
  colorPickerRef.value?.click()
}

const openImagePicker = () => {
  imagePickerRef.value?.click()
}

const uploadBackgroundImage = (event: Event) => {
  const input = event.target as HTMLInputElement

  if (input.files && input.files[0]) {
    emit('updateBackgroundImage', input.files[0])
  }
}

const removeBackgroundImage = () => {
  emit('updateBackgroundImage', null)
}

const toggleBackgroundRenderMode = () => {
  backgroundRenderMode.value =
    backgroundRenderMode.value === 'panorama' ? 'tiled' : 'panorama'
}
</script>
