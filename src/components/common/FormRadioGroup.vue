<template>
  <RadioGroup
    v-model="modelValue"
    :name="id"
    orientation="horizontal"
    class="gap-4 max-sm:flex-wrap"
  >
    <div
      v-for="option in normalizedOptions"
      :key="option.value"
      class="flex items-center"
    >
      <RadioGroupItem :id="`${id}-${option.value}`" :value="option.value" />
      <label :for="`${id}-${option.value}`" class="ml-2 cursor-pointer">
        {{ option.text }}
      </label>
    </div>
  </RadioGroup>
</template>

<script setup lang="ts">
import RadioGroup from '@comfyorg/design-system/radio-group/RadioGroup'
import RadioGroupItem from '@comfyorg/design-system/radio-group/RadioGroupItem'
import type { SettingOption } from '@comfyorg/settings-core/types'
import { computed } from 'vue'

const { options = [] } = defineProps<{
  options?: (string | SettingOption)[]
  id?: string
}>()

const modelValue = defineModel<string | number | null>()

const normalizedOptions = computed(() =>
  options.map((option) =>
    typeof option === 'string'
      ? { text: option, value: option }
      : { text: option.text, value: option.value ?? option.text },
  ),
)
</script>
