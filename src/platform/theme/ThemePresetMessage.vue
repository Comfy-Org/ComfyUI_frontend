<template>
  <Message severity="info" class="@container">
    <template #icon>
      <i class="icon-[lucide--palette]" />
    </template>
    <div
      class="flex flex-col gap-3 @md:flex-row @md:items-center @md:justify-between"
    >
      <div class="shrink-0 text-sm font-medium">
        {{ $t('settingsCategories.ColorPalette') }}
      </div>
      <div
        class="flex w-full min-w-0 flex-col gap-2 @md:w-auto @md:flex-row @md:items-center"
      >
        <AppSingleSelect
          v-model="activePresetId"
          class="w-full min-w-0 @md:w-44"
          :options="paletteOptions"
        />
        <div class="flex shrink-0 items-center justify-end gap-1">
          <Button
            size="icon"
            variant="textonly"
            :title="$t('g.export')"
            @click="themeService.exportThemePreset(activePresetId)"
          >
            <i class="icon-[lucide--file-output]" />
          </Button>
          <Button
            size="icon"
            variant="textonly"
            :title="$t('g.import')"
            @click="importCustomPalette"
          >
            <i class="icon-[lucide--file-input]" />
          </Button>
          <Button
            size="icon"
            variant="destructive-textonly"
            :title="$t('g.delete')"
            :disabled="!themeStore.isCustomPreset(activePresetId)"
            @click="themeService.deleteCustomThemePreset(activePresetId)"
          >
            <i class="icon-[lucide--trash-2]" />
          </Button>
        </div>
      </div>
    </div>
  </Message>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import Message from '@comfyorg/design-system/message/Message'
import { storeToRefs } from 'pinia'
import { computed } from 'vue'

import AppSingleSelect from '@/components/common/AppSingleSelect.vue'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useThemeService } from '@/platform/theme/themeService'
import { useThemeStore } from '@/platform/theme/themeStore'

const settingStore = useSettingStore()
const themeStore = useThemeStore()
const themeService = useThemeService()
const { presets, activePresetId } = storeToRefs(themeStore)
const paletteOptions = computed(() =>
  presets.value.map(({ id, name }) => ({ name, value: id })),
)

const importCustomPalette = async () => {
  const palette = await themeService.importThemePreset()
  if (palette) {
    await settingStore.set('Comfy.ColorPalette', palette.id)
  }
}
</script>
