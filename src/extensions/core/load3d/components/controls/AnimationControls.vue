<template>
  <div
    v-if="animations && animations.length > 0"
    class="pointer-events-auto absolute top-0 left-0 z-10 flex w-full flex-col items-center gap-2 pt-2"
  >
    <div class="flex items-center justify-center gap-2">
      <Button
        size="icon"
        variant="textonly"
        class="rounded-full"
        :aria-label="$t('g.playPause')"
        @click="togglePlay"
      >
        <i
          :class="
            cn(
              'size-4.5 text-foreground',
              playing ? 'icon-[lucide--pause]' : 'icon-[lucide--play]',
            )
          "
        />
      </Button>

      <Select
        :model-value="selectedSpeed != null ? String(selectedSpeed) : undefined"
        @update:model-value="(val) => (selectedSpeed = Number(val))"
      >
        <SelectTrigger size="md" class="w-24">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem
            v-for="opt in speedOptions"
            :key="opt.value"
            :value="String(opt.value)"
          >
            {{ opt.name }}
          </SelectItem>
        </SelectContent>
      </Select>

      <Select
        :model-value="
          selectedAnimation != null ? String(selectedAnimation) : undefined
        "
        @update:model-value="(val) => (selectedAnimation = Number(val))"
      >
        <SelectTrigger size="md" class="w-32">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem
            v-for="anim in animations"
            :key="anim.index"
            :value="String(anim.index)"
          >
            {{ anim.name }}
          </SelectItem>
        </SelectContent>
      </Select>
    </div>

    <div class="flex w-full max-w-xs items-center gap-2 px-4">
      <Slider
        :model-value="[animationProgress]"
        :min="0"
        :max="100"
        :step="0.1"
        class="flex-1"
        @update:model-value="handleSliderChange"
      />
      <span class="min-w-16 text-xs text-foreground">
        {{ formatAnimationTime(currentTime) }} /
        {{ formatAnimationTime(animationDuration) }}
      </span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { cn } from '@comfyorg/tailwind-utils'
import { computed } from 'vue'

import { formatAnimationTime } from '@/extensions/core/load3d/components/formatAnimationTime'
import Button from '@comfyorg/design-system/button/Button'
import Select from '@comfyorg/design-system/select/Select'
import SelectContent from '@comfyorg/design-system/select/SelectContent'
import SelectItem from '@comfyorg/design-system/select/SelectItem'
import SelectTrigger from '@comfyorg/design-system/select/SelectTrigger'
import SelectValue from '@comfyorg/design-system/select/SelectValue'
import Slider from '@comfyorg/design-system/slider/Slider'

type Animation = { name: string; index: number }

const animations = defineModel<Animation[]>('animations')
const playing = defineModel<boolean>('playing')
const selectedSpeed = defineModel<number>('selectedSpeed')
const selectedAnimation = defineModel<number>('selectedAnimation')
const animationProgress = defineModel<number>('animationProgress', {
  default: 0,
})
const animationDuration = defineModel<number>('animationDuration', {
  default: 0,
})

const emit = defineEmits<{
  seek: [progress: number]
}>()

const speedOptions = [
  { name: '0.1x', value: 0.1 },
  { name: '0.5x', value: 0.5 },
  { name: '1x', value: 1 },
  { name: '1.5x', value: 1.5 },
  { name: '2x', value: 2 },
]

const currentTime = computed(() => {
  if (!animationDuration.value) return 0
  return (animationProgress.value / 100) * animationDuration.value
})

function togglePlay() {
  playing.value = !playing.value
}

function handleSliderChange(value: number[] | undefined) {
  if (!value) return
  const progress = value[0]
  animationProgress.value = progress
  emit('seek', progress)
}
</script>
