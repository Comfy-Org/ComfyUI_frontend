<script setup lang="ts">
import { cn } from '@comfyorg/tailwind-utils'
import { DropdownMenuItem } from 'reka-ui'
import { computed, toValue, useId } from 'vue'

import MenuFilter from './MenuFilter.vue'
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

const submenuId = useId()
</script>

<template>
  <DropdownMenuItem
    as-child
    :disabled="isDisabled"
    @select.prevent="emit('toggle')"
  >
    <button
      type="button"
      data-part="menu-item"
      data-testid="menu-inline-submenu-trigger"
      :data-disabled="isDisabled ? '' : undefined"
      :disabled="isDisabled"
      :aria-expanded="expanded"
      aria-haspopup="menu"
      :aria-controls="submenuId"
      :class="
        cn(
          menuItemClass,
          'w-full text-left [&[aria-expanded=true]_[data-part=menu-submenu-indicator]]:rotate-90',
          expanded && 'bg-accent',
          toValue(item.class),
        )
      "
    >
      <slot />
    </button>
  </DropdownMenuItem>
  <div
    v-if="expanded"
    :id="submenuId"
    data-testid="menu-inline-submenu"
    class="ml-3 border-l border-border pl-2"
  >
    <template v-if="item.items">
      <MenuFilter
        v-if="item.filter"
        v-slot="{ items }"
        inline
        :filter="item.filter"
        :items="item.items"
      >
        <slot name="content" :items />
      </MenuFilter>
      <slot v-else name="content" :items="item.items" />
    </template>
    <MenuRadioGroup
      v-else
      :model-value="toValue(item.radioGroup.value)"
      :options="item.radioGroup.options"
      @select="emit('select')"
    />
  </div>
</template>
