<script setup lang="ts">
import Badge from '@comfyorg/design-system/badge/Badge.vue'
import { cn } from '@comfyorg/tailwind-utils'
import { toValue } from 'vue'

import OverlayIcon from '@comfyorg/design-system/common/OverlayIcon.vue'
import Switch from '@comfyorg/design-system/switch/Switch.vue'

import type { MenuItem } from './types'

const { hasSubmenu, item } = defineProps<{
  hasSubmenu: boolean
  item: MenuItem
}>()
</script>

<template>
  <span
    v-if="item.swatch"
    data-part="menu-item-swatch"
    class="size-5 shrink-0 rounded-full border"
    :style="{ backgroundColor: item.swatch }"
  />
  <OverlayIcon v-else-if="item.overlayIcon" v-bind="item.overlayIcon" />
  <i v-else-if="item.icon" :class="item.icon" />
  <span class="min-w-0 flex-1">
    <span class="block truncate">{{ toValue(item.label) }}</span>
    <span
      v-if="item.description"
      class="block max-w-64 text-xs whitespace-normal text-muted-foreground"
      >{{ toValue(item.description) }}</span
    >
  </span>
  <span
    v-if="item.detail"
    class="ml-4 text-xs text-nowrap text-muted-foreground"
  >
    {{ item.detail }}
  </span>
  <i v-if="item.trailingIcon" :class="cn(item.trailingIcon, 'ml-auto')" />
  <Badge
    v-if="item.badge"
    variant="pill"
    severity="default"
    class="ml-3 px-1.5 uppercase"
  >
    {{ item.badge }}
  </Badge>
  <i
    v-if="hasSubmenu"
    data-testid="menu-item-submenu-indicator"
    data-part="menu-submenu-indicator"
    class="ml-auto icon-[lucide--chevron-right]"
  />
  <Switch
    v-else-if="item.presentation === 'switch'"
    :model-value="toValue(item.checked)"
    class="pointer-events-none ml-4"
    aria-hidden="true"
    readonly
    tabindex="-1"
  />
  <i
    v-else-if="item.checked !== undefined"
    data-testid="menu-item-indicator"
    :class="
      cn('ml-auto icon-[lucide--check]', !toValue(item.checked) && 'invisible')
    "
  />
  <span
    v-if="!hasSubmenu && toValue(item.shortcut)"
    data-part="menu-shortcut"
    class="ml-auto rounded-sm border bg-secondary p-1 text-xs text-nowrap text-muted-foreground"
  >
    {{ toValue(item.shortcut) }}
  </span>
</template>
