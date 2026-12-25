<template>
  <div :class="cn('flex items-center gap-2', className)">
    <Button v-if="showSaveButton" size="lg" @click="handleSavePreset">
      {{ $t('g.keybindingPresets.saveChanges') }}
    </Button>
    <Select v-model="selectedPreset">
      <SelectTrigger class="w-64 max-w-full">
        <SelectValue :placeholder="$t('g.keybindingPresets.default')">
          {{ displayLabel }}
        </SelectValue>
      </SelectTrigger>
      <SelectContent class="max-w-64 min-w-0">
        <div class="max-w-60">
          <SelectItem
            value="default"
            class="max-w-60 p-2 data-[state=checked]:bg-transparent"
          >
            {{ $t('g.keybindingPresets.default') }}
          </SelectItem>
          <SelectItem
            v-for="name in presetNames"
            :key="name"
            :value="name"
            class="max-w-60 p-2 data-[state=checked]:bg-transparent"
          >
            {{ name }}
          </SelectItem>
          <hr class="h-px max-w-60 border" />
          <button
            class="relative flex w-full max-w-60 cursor-pointer items-center justify-between gap-3 rounded-sm border-none bg-transparent p-2 text-sm outline-none select-none hover:bg-accent focus:bg-accent"
            @click.stop="handleImportFromDropdown"
          >
            <span class="truncate">
              {{ $t('g.keybindingPresets.importKeybindingPreset') }}
            </span>
            <i
              class="icon-[lucide--file-input] text-foreground"
              aria-hidden="true"
            />
          </button>
        </div>
      </SelectContent>
    </Select>
  </div>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import Select from '@comfyorg/design-system/select/Select'
import SelectContent from '@comfyorg/design-system/select/SelectContent'
import SelectItem from '@comfyorg/design-system/select/SelectItem'
import SelectTrigger from '@comfyorg/design-system/select/SelectTrigger'
import SelectValue from '@comfyorg/design-system/select/SelectValue'
import { useKeybindingStore } from '@comfyorg/keybindings/keybindingStore'
import { cn } from '@comfyorg/tailwind-utils'
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useKeybindingPresetService } from '@/platform/keybindings/presetService'

const { presetNames, class: className } = defineProps<{
  presetNames: string[]
  class?: string
}>()

const emit = defineEmits<{
  'presets-changed': []
}>()

const { t } = useI18n()
const keybindingStore = useKeybindingStore()
const presetService = useKeybindingPresetService()

const selectedPreset = ref(keybindingStore.currentPresetName)

const displayLabel = computed(() => {
  const name =
    selectedPreset.value === 'default'
      ? t('g.keybindingPresets.default')
      : selectedPreset.value
  return keybindingStore.isCurrentPresetModified ? `${name} *` : name
})

watch(selectedPreset, async (newValue) => {
  if (newValue !== keybindingStore.currentPresetName) {
    await presetService.switchPreset(newValue)
    selectedPreset.value = keybindingStore.currentPresetName
    emit('presets-changed')
  }
})

watch(
  () => keybindingStore.currentPresetName,
  (name) => {
    selectedPreset.value = name
  },
)

const showSaveButton = computed(
  () =>
    keybindingStore.currentPresetName !== 'default' &&
    keybindingStore.isCurrentPresetModified,
)

async function handleSavePreset() {
  await presetService.savePreset(keybindingStore.currentPresetName)
}

async function handleImportFromDropdown() {
  await presetService.importPreset()
  emit('presets-changed')
}
</script>
