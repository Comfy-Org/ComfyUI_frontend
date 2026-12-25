<script setup lang="ts">
import { useMediaQuery } from '@vueuse/core'
import { computed } from 'vue'

import MenuInlineSubmenu from './MenuInlineSubmenu.vue'
import MenuSubmenu from './MenuSubmenu.vue'
import type { MenuItemRadioGroup, MenuItemSubmenu } from './types'

const {
  expanded,
  item,
  mobileSheet = false,
} = defineProps<{
  expanded: boolean
  item: MenuItemSubmenu | MenuItemRadioGroup
  mobileSheet?: boolean
}>()

const emit = defineEmits<{
  select: []
  toggle: []
}>()

const isDesktop = useMediaQuery('(min-width: 640px)')
const isInlineSubmenu = computed(() => mobileSheet && !isDesktop.value)
</script>

<template>
  <MenuInlineSubmenu
    v-if="isInlineSubmenu"
    :item
    :expanded
    @toggle="emit('toggle')"
    @select="emit('select')"
  >
    <slot />
    <template #content="{ items: childItems }">
      <slot name="content" :items="childItems" />
    </template>
  </MenuInlineSubmenu>
  <MenuSubmenu v-else :item>
    <slot />
    <template #content="{ items: childItems }">
      <slot name="content" :items="childItems" />
    </template>
  </MenuSubmenu>
</template>
