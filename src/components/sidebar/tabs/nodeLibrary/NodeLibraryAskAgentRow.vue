<template>
  <div :class="cn('px-2', divided && 'mt-2 border-t pt-2')">
    <button
      type="button"
      :class="cn(treeItemClass, 'px-2')"
      @click="emit('click')"
    >
      <i
        aria-hidden="true"
        class="icon-[lucide--astroid] text-muted-foreground"
      />
      <span class="min-w-0 flex-1 truncate text-left">
        {{ $t(askKeys.label) }}
      </span>
    </button>
  </div>
</template>

<script setup lang="ts">
import { treeItemClass } from '@comfyorg/design-system/lib/tree/treeStyles'
import { cn } from '@comfyorg/tailwind-utils'

import { computed } from 'vue'

import {
  nodeSearchAskKeys,
  useCanInstallNodePacks
} from '@/components/searchbox/nodeSearchAgentContext'

const { divided = false } = defineProps<{ divided?: boolean }>()
const canInstallPacks = useCanInstallNodePacks()
const askKeys = computed(() =>
  nodeSearchAskKeys({ canInstallPacks: canInstallPacks.value })
)
const emit = defineEmits<{ click: [] }>()
</script>
