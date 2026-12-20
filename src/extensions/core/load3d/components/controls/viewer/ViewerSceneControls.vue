<template>
  <div class="space-y-4">
    <div v-if="!hasBackgroundImage" class="flex flex-col gap-2">
      <label>
        {{ $t('load3d.backgroundColor') }}
      </label>
      <input v-model="backgroundColor" type="color" class="h-8 w-full" />
    </div>

    <div class="flex items-center gap-2">
      <input
        id="showGrid"
        v-model="showGrid"
        type="checkbox"
        name="showGrid"
        class="size-4 cursor-pointer accent-muted-foreground"
      />
      <label for="showGrid" class="cursor-pointer">
        {{ $t('load3d.showGrid') }}
      </label>
    </div>

    <div v-if="!hasBackgroundImage && !disableBackgroundUpload">
      <Button variant="secondary" class="w-full" @click="openImagePicker">
        <i class="icon-[lucide--image]" />
        {{ $t('load3d.uploadBackgroundImage') }}
      </Button>
      <input
        ref="imagePickerRef"
        type="file"
        accept="image/*"
        class="hidden"
        @change="handleImageUpload"
      />
    </div>

    <div v-if="hasBackgroundImage" class="space-y-2">
      <div class="flex gap-2">
        <Button
          :variant="backgroundRenderMode === 'tiled' ? 'primary' : 'secondary'"
          class="flex-1"
          @click="setBackgroundRenderMode('tiled')"
        >
          <i class="icon-[lucide--layout-grid]" />
          {{ $t('load3d.tiledMode') }}
        </Button>
        <Button
          :variant="
            backgroundRenderMode === 'panorama' ? 'primary' : 'secondary'
          "
          class="flex-1"
          @click="setBackgroundRenderMode('panorama')"
        >
          <i class="icon-[lucide--globe]" />
          {{ $t('load3d.panoramaMode') }}
        </Button>
      </div>
      <Button variant="secondary" class="w-full" @click="removeBackgroundImage">
        <i class="icon-[lucide--x]" />
        {{ $t('load3d.removeBackgroundImage') }}
      </Button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue'

import Button from '@comfyorg/design-system/button/Button'

const backgroundColor = defineModel<string>('backgroundColor')
const showGrid = defineModel<boolean>('showGrid')
const backgroundRenderMode = defineModel<'tiled' | 'panorama'>(
  'backgroundRenderMode',
)

defineProps<{
  hasBackgroundImage?: boolean
  disableBackgroundUpload?: boolean
}>()

const emit = defineEmits<{
  (e: 'updateBackgroundImage', file: File | null): void
}>()

const imagePickerRef = ref<HTMLInputElement | null>(null)

const openImagePicker = () => {
  imagePickerRef.value?.click()
}

const handleImageUpload = (event: Event) => {
  const input = event.target as HTMLInputElement
  if (input.files && input.files[0]) {
    emit('updateBackgroundImage', input.files[0])
  }

  input.value = ''
}

const removeBackgroundImage = () => {
  emit('updateBackgroundImage', null)
}

const setBackgroundRenderMode = (mode: 'tiled' | 'panorama') => {
  backgroundRenderMode.value = mode
}
</script>
