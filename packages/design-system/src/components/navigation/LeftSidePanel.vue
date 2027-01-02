<template>
  <div
    data-slot="left-side-panel"
    class="flex min-h-0 scrollbar-hide w-full flex-auto flex-col gap-1 overflow-y-auto bg-card px-3"
  >
    <template
      v-for="item in navItems"
      :key="'title' in item ? item.title : item.id"
    >
      <div v-if="'items' in item" class="flex flex-col gap-2">
        <NavTitle
          v-model="collapsedGroups[item.title]"
          :title="item.title"
          :collapsible="item.collapsible"
        />
        <template v-if="!item.collapsible || !collapsedGroups[item.title]">
          <NavItem
            v-for="subItem in item.items"
            :key="subItem.id"
            :icon="subItem.icon"
            :badge="subItem.badge"
            :active="activeItem === subItem.id"
            @click="activeItem = subItem.id"
          >
            {{ subItem.label }}
          </NavItem>
        </template>
      </div>
      <div v-else class="flex flex-col gap-2">
        <NavItem
          :icon="item.icon"
          :badge="item.badge"
          :active="activeItem === item.id"
          @click="activeItem = item.id"
        >
          {{ item.label }}
        </NavItem>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import type {
  NavGroupData,
  NavItemData,
} from '@comfyorg/design-system/lib/navigation/types'
import NavItem from '@comfyorg/design-system/navigation/NavItem'
import NavTitle from '@comfyorg/design-system/navigation/NavTitle'
import { computed, ref } from 'vue'

const { navItems = [], modelValue } = defineProps<{
  navItems?: (NavItemData | NavGroupData)[]
  modelValue?: string | null
}>()

const emit = defineEmits<{
  'update:modelValue': [value: string | null]
}>()

// Track collapsed state for each group
const collapsedGroups = ref<Record<string, boolean>>({})

const getFirstItemId = () => {
  if (!navItems || navItems.length === 0) {
    return null
  }

  const firstEntry = navItems[0]

  if ('items' in firstEntry && firstEntry.items.length > 0) {
    return firstEntry.items[0].id
  }
  if ('id' in firstEntry) {
    return firstEntry.id
  }

  return null
}

const activeItem = computed({
  get: () => modelValue ?? getFirstItemId(),
  set: (value: string | null) => emit('update:modelValue', value),
})
</script>
