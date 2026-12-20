<template>
  <div class="flex w-full min-w-0 items-center gap-2">
    <div class="flex min-w-0 flex-1 flex-col gap-1">
      <span class="truncate text-sm">{{ $t(askKeys.label) }}</span>
      <span
        v-if="askKeys.description"
        class="truncate text-xs text-muted-foreground"
      >
        {{ $t(askKeys.description) }}
      </span>
    </div>
    <Badge variant="pill" severity="secondary" class="bg-accent/80">
      <i aria-hidden="true" class="icon-[lucide--astroid] size-3" />
      {{ $t('nodeSearch.askAgent.badge') }}
    </Badge>
  </div>
</template>

<script setup lang="ts">
import Badge from '@comfyorg/design-system/badge/Badge'

import { computed } from 'vue'

import {
  nodeSearchRowKeys,
  useCanInstallNodePacks,
} from '@/components/searchbox/nodeSearchAgentContext'

const canInstallPacks = useCanInstallNodePacks()
const askKeys = computed(() =>
  nodeSearchRowKeys({ canInstallPacks: canInstallPacks.value }),
)
</script>
