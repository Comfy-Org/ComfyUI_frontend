<script setup lang="ts">
import { DropdownMenuLabel } from 'reka-ui'

import MenuItemContent from '@comfyorg/design-system/menu/MenuItemContent'
import MenuRadioItem from '@comfyorg/design-system/menu/MenuRadioItem'
import { cn } from '@comfyorg/tailwind-utils'

export interface ComposerRadioMenuEntry {
  readonly value: string
  readonly isSavingOption: boolean
  readonly ariaBusy: true | undefined
  readonly item: {
    readonly label: string
    readonly description?: string
    readonly icon?: string
    readonly trailingIcon?: string
    readonly checked?: boolean
  }
}

const { label, entries, disabled } = defineProps<{
  label: string
  entries: readonly ComposerRadioMenuEntry[]
  disabled: boolean
}>()
</script>

<template>
  <DropdownMenuLabel class="px-3 py-1.5 text-xs text-muted-foreground">
    {{ label }}
  </DropdownMenuLabel>
  <MenuRadioItem
    v-for="entry in entries"
    :key="entry.value"
    :value="entry.value"
    :disabled
    :aria-busy="entry.ariaBusy"
    :class="
      cn(
        'items-start [&>i]:mt-0.5',
        entry.isSavingOption && 'data-disabled:opacity-100',
      )
    "
    @select.prevent
  >
    <MenuItemContent :item="entry.item" :has-submenu="false" />
  </MenuRadioItem>
</template>
