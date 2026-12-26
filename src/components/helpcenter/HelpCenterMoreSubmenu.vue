<template>
  <Teleport :to="teleportTo" :disabled="disabled">
    <div
      v-if="visible"
      :id="id"
      ref="submenuElement"
      class="more-submenu"
      :style="style"
      @mouseenter="emit('hover')"
      @mouseleave="emit('leave')"
    >
      <template v-for="submenuItem in items" :key="submenuItem.key">
        <div
          v-if="submenuItem.type === 'divider'"
          v-show="submenuItem.visible !== false"
          class="submenu-divider"
        />
        <button
          v-else
          v-show="submenuItem.visible !== false"
          type="button"
          class="help-menu-item submenu-item"
          role="menuitem"
          @click="submenuItem.action?.()"
        >
          <span class="menu-label">{{ submenuItem.label }}</span>
        </button>
      </template>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { useTemplateRef } from 'vue'
import type { CSSProperties } from 'vue'

interface SubmenuItem {
  key: string
  type?: 'item' | 'divider'
  visible?: boolean
  label?: string
  action?: () => void
}

defineProps<{
  id?: string
  visible: boolean
  items: SubmenuItem[]
  style?: CSSProperties
  teleportTo?: string | HTMLElement
  disabled?: boolean
}>()

const emit = defineEmits<{
  hover: []
  leave: []
}>()

const submenuElement = useTemplateRef<HTMLElement>('submenuElement')

defineExpose({
  getHeight: () => submenuElement.value?.offsetHeight ?? 0,
})
</script>

<style scoped>
.more-submenu {
  width: 210px;
  flex-shrink: 0;
  padding: 12px 8px;
  background: var(--popover);
  border-radius: 8px;
  border: 1px solid var(--border);
  box-shadow: var(--shadow-sm);
  overflow: hidden;
  transition: opacity 0.15s ease-out;
}

.submenu-item {
  display: flex;
  align-items: center;
  width: 100%;
  padding: 8px;
  height: 32px;
  min-height: 24px;
  gap: 8px;
  background: transparent;
  border: none;
  border-radius: 4px;
  cursor: pointer;
  transition: background-color 0.2s;
  color: var(--foreground);
  font-size: 0.9rem;
  font-weight: inherit;
  line-height: inherit;
  text-align: left;
}

.menu-label {
  flex: 1;
}

.submenu-item:hover {
  background-color: var(--accent);
}

.submenu-item:focus,
.submenu-item:focus-visible {
  outline: none;
  box-shadow: none;
}

.submenu-divider {
  height: 1px;
  background: var(--border);
  margin: 4px 0;
}

@media (max-width: 639px) {
  .more-submenu {
    width: 100%;
  }

  .submenu-item {
    height: 44px;
  }
}
</style>
