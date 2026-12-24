<template>
  <div
    v-if="store.showsNodeButton && nodes.length > 0"
    class="flex items-center"
  >
    <Button
      variant="inverted"
      class="rounded-r-none"
      :tooltip="choice.label"
      :aria-label="choice.label"
      data-testid="copy-from-node-button"
      @click="act"
    >
      <i :class="cn(choice.icon)" aria-hidden="true" />
    </Button>
    <Menu v-model:open="open" :items align="end">
      <template #trigger>
        <Button
          variant="inverted"
          class="w-5 rounded-l-none px-0"
          :aria-label="CHOOSE_LABEL"
        >
          <i class="icon-[lucide--chevron-down] size-3" aria-hidden="true" />
        </Button>
      </template>
    </Menu>
  </div>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import type { MenuItem } from '@comfyorg/design-system/lib/menu/types'
import Menu from '@comfyorg/design-system/menu/Menu'
import { cn } from '@comfyorg/tailwind-utils'
import { computed, ref } from 'vue'

import { useToast } from '@/components/ui/toast/toastStore'
import type { NodeButtonTarget } from '@/prototypes/des1417/bridge'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { isLGraphNode } from '@/utils/litegraphUtil'

import { copyNodes } from './copyForAssistant'
import { useOutsideAssistantStore } from './outsideAssistantStore'

const CHOOSE_LABEL = 'Choose where to ask'

const store = useOutsideAssistantStore()
const canvasStore = useCanvasStore()
const open = ref(false)

const nodes = computed(() => canvasStore.selectedItems.filter(isLGraphNode))

const choices = computed(() => [
  {
    target: 'comfy' as NodeButtonTarget,
    label: 'Ask Comfy Agent',
    icon: 'icon-[lucide--astroid]',
  },
  ...store.connected.map(({ id, agent }) => ({
    target: id as NodeButtonTarget,
    label: `Copy for ${agent.name}`,
    icon: agent.icon,
  })),
])
const choice = computed(
  () =>
    choices.value.find(({ target }) => target === store.nodeButtonTarget) ??
    choices.value[0],
)

const items = computed<MenuItem[]>(() =>
  choices.value.map(({ target, label, icon }) => ({
    label,
    icon,
    checked: () => store.nodeButtonTarget === target,
    command: () => {
      store.nodeButtonTarget = target
      open.value = false
    },
  })),
)

function act() {
  if (store.nodeButtonTarget === 'comfy')
    useToast().info('Comfy Agent is not part of this prototype')
  else void copyNodes(nodes.value)
}
</script>
