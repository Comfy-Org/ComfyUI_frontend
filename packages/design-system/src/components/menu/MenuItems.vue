<script setup lang="ts">
import { createReusableTemplate } from '@vueuse/core'
import { computed, ref, toValue } from 'vue'
import type { Slot } from 'vue'

import MenuAction from './MenuAction.vue'
import MenuItemContent from './MenuItemContent.vue'
import MenuSeparator from './MenuSeparator.vue'
import MenuSubmenuEntry from './MenuSubmenuEntry.vue'
import type { MenuItem, MenuItemAction, MenuItemSlotProps } from './types'

defineOptions({ name: 'MenuItems' })

const [DefineItemContent, ReuseItemContent] =
  createReusableTemplate<MenuItemSlotProps>()

const {
  itemContent,
  items,
  mobileSheet = false,
} = defineProps<{
  items: MenuItem[]
  itemContent?: Slot<MenuItemSlotProps>
  mobileSheet?: boolean
}>()

const emit = defineEmits<{
  select: []
  activate: [item: MenuItemAction]
}>()

const visibleItems = computed(() =>
  items.filter((item) => toValue(item.visible) !== false),
)

const expandedKey = ref<string | number | null>(null)

function itemKey(item: MenuItem, index: number) {
  return item.key ?? toValue(item.label) ?? index
}

function toggleSubmenu(key: string | number) {
  expandedKey.value = expandedKey.value === key ? null : key
}
</script>

<template>
  <DefineItemContent v-slot="{ item, hasSubmenu }">
    <component
      :is="itemContent"
      v-if="itemContent"
      v-bind="{ item, hasSubmenu }"
    />
    <slot v-else name="item" :item :has-submenu>
      <MenuItemContent :item :has-submenu />
    </slot>
  </DefineItemContent>
  <template
    v-for="(item, index) in visibleItems"
    :key="item.key ?? toValue(item.label) ?? index"
  >
    <MenuSeparator v-if="item.separator" />
    <MenuSubmenuEntry
      v-else-if="item.items || item.radioGroup"
      :item
      :expanded="expandedKey === itemKey(item, index)"
      :mobile-sheet="mobileSheet"
      @toggle="toggleSubmenu(itemKey(item, index))"
      @select="emit('select')"
    >
      <ReuseItemContent :item :has-submenu="true" />
      <template #content="{ items: childItems }">
        <MenuItems
          :items="childItems"
          :item-content="itemContent ?? $slots.item"
          :mobile-sheet="mobileSheet"
          @select="emit('select')"
          @activate="emit('activate', $event)"
        />
      </template>
    </MenuSubmenuEntry>
    <MenuAction
      v-else
      :item
      :allow-commandless="Boolean(itemContent ?? $slots.item)"
      @select="emit('select')"
      @activate="emit('activate', $event)"
    >
      <ReuseItemContent :item :has-submenu="false" />
    </MenuAction>
  </template>
</template>
