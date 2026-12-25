<script setup lang="ts">
import { cn } from '@comfyorg/tailwind-utils'
import { computed, toValue } from 'vue'

import MenuRadioGroup from './MenuRadioGroup.vue'
import { menuItemClass } from './menuStyles'
import type { MenuItemRadioGroup, MenuItemSubmenu } from './types'

const { expanded, item } = defineProps<{
  expanded: boolean
  item: MenuItemSubmenu | MenuItemRadioGroup
}>()

const emit = defineEmits<{
  select: []
  toggle: []
}>()

const isDisabled = computed(
  () =>
    toValue(item.disabled) ||
    (item.items ?? item.radioGroup.options).length === 0,
)
</script>

<template>
  <button
    type="button"
    data-part="menu-item"
    data-testid="menu-inline-submenu-trigger"
    :data-disabled="isDisabled ? '' : undefined"
    :disabled="isDisabled"
    :aria-expanded="expanded"
    :class="
      cn(
        menuItemClass,
        'w-full text-left [&[aria-expanded=true]_[data-part=menu-submenu-indicator]]:rotate-90',
        expanded && 'bg-accent',
        toValue(item.class),
      )
    "
    @click="emit('toggle')"
  >
    <slot />
  </button>
  <div
    v-if="expanded"
    data-testid="menu-inline-submenu"
    class="ml-3 border-l border-border pl-2"
  >
    <template v-if="item.items">
      <slot name="content" :items="item.items" />
    </template>
    <MenuRadioGroup
      v-else
      :model-value="toValue(item.radioGroup.value)"
      :options="item.radioGroup.options"
      @select="emit('select')"
    />
  </div>
</template>
