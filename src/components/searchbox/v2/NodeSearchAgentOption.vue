<template>
  <div class="flex w-full min-w-0 items-center gap-2">
    <div class="flex min-w-0 flex-1 flex-col gap-1">
      <span class="truncate text-sm">{{ $t(NODE_SEARCH_ASK_KEYS.label) }}</span>
      <span class="truncate text-xs text-muted-foreground">
        {{ $t(NODE_SEARCH_ASK_KEYS.description) }}
      </span>
    </div>
    <span
      class="flex h-[18px] shrink-0 items-center gap-1 rounded-full bg-accent/80 px-2"
    >
      <i aria-hidden="true" class="icon-[lucide--astroid] size-3" />
      <span class="text-2xs">{{ $t('nodeSearch.askAgent.badge') }}</span>
    </span>
  </div>
</template>

<script setup lang="ts">
import { NODE_SEARCH_ASK_KEYS } from '@/components/searchbox/nodeSearchAgentContext'
</script>
