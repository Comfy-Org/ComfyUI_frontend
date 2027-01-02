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

const PHONE_LAYOUT_QUERY =
  '(max-width: 639px), (max-height: 500px) and (pointer: coarse)'
const isPhoneViewport = useMediaQuery(PHONE_LAYOUT_QUERY)
const isInlineSubmenu = computed(() => mobileSheet && isPhoneViewport.value)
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
