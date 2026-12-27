<template>
  <Menu align="end" :modal="false" :label="$t('assetDetails.zoom')">
    <template #trigger>
      <Button
        variant="secondary"
        :disabled
        class="shrink-0 justify-between tabular-nums"
        :aria-label="$t('assetDetails.zoomLevel', { level: label })"
        data-testid="asset-details-zoom"
      >
        <span class="grid justify-items-start">
          <span class="col-start-1 row-start-1">{{ label }}</span>
          <span
            v-for="widest in reserved"
            :key="widest"
            class="invisible col-start-1 row-start-1"
            aria-hidden="true"
          >
            {{ widest }}
          </span>
        </span>
        <i class="icon-[lucide--chevron-down]" />
      </Button>
    </template>
    <MenuRadioGroup
      :model-value="choice"
      :options
      @update:model-value="choose"
    />
  </Menu>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import Menu from '@comfyorg/design-system/menu/Menu'
import MenuRadioGroup from '@comfyorg/design-system/menu/MenuRadioGroup'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { MAX_IMAGE_ZOOM } from '@/platform/assets/composables/useImageZoom'

const ZOOM_LEVELS = [0.5, 1, 2]

const { scale, disabled = false } = defineProps<{
  /** The zoom as a ratio of the image's own size; `null` while it fits the view. */
  scale: number | null
  disabled?: boolean
}>()

const emit = defineEmits<{
  fit: []
  zoomTo: [scale: number]
}>()

const { t, locale } = useI18n()

const percent = computed(
  () => new Intl.NumberFormat(locale.value, { style: 'percent' }),
)
const label = computed(() =>
  scale === null ? t('assetDetails.fit') : percent.value.format(scale),
)
const reserved = computed(() => [
  t('assetDetails.fit'),
  percent.value.format(MAX_IMAGE_ZOOM),
])
const choice = computed(() => {
  if (scale === null) return 'fit'
  const shown = percent.value.format(scale)
  const level = ZOOM_LEVELS.find((each) => percent.value.format(each) === shown)
  return String(level ?? scale)
})
const options = computed(() => [
  { value: 'fit', label: t('assetDetails.fit') },
  ...ZOOM_LEVELS.map((level) => ({
    value: String(level),
    label: percent.value.format(level),
  })),
])

function choose(value: string) {
  if (value === 'fit') emit('fit')
  else emit('zoomTo', Number(value))
}
</script>
