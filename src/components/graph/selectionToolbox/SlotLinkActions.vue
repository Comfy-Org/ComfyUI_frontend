<template>
  <template v-for="option in options" :key="option.id">
    <Menu
      v-if="option.submenu"
      :items="toMenuItems(option.submenu)"
      class="max-w-80"
    >
      <template #trigger="{ open }">
        <Button
          :tooltip="option.label"
          :aria-label="option.label"
          variant="muted-textonly"
          :disabled="option.disabled"
          :class="cn('gap-0.5', open && 'bg-accent')"
        >
          <i :class="option.icon" />
          <i class="icon-[lucide--chevron-down] size-2.5" />
        </Button>
      </template>
    </Menu>
    <ToolboxButton
      v-else
      :label="option.label ?? ''"
      :icon="option.icon"
      @click="option.action?.()"
    />
  </template>
</template>

<script setup lang="ts">
import { cn } from '@comfyorg/tailwind-utils'

import ToolboxButton from '@/components/graph/selectionToolbox/ToolboxButton.vue'
import Button from '@comfyorg/design-system/button/Button'
import Menu from '@comfyorg/design-system/menu/Menu'
import type { MenuItem } from '@comfyorg/design-system/lib/menu/types'
import type { MenuOption, SubMenuOption } from '@/composables/graph/menuOption'

const { options } = defineProps<{ options: MenuOption[] }>()

function toMenuItems(entries: readonly SubMenuOption[]): MenuItem[] {
  return entries.map(({ label, detail, action, submenu }) =>
    submenu
      ? { label, detail, items: toMenuItems(submenu) }
      : { label, detail, command: action }
  )
}
</script>
