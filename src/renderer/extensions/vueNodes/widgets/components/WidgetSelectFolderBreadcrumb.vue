<template>
  <span
    class="flex min-w-0 flex-1 items-center overflow-hidden px-1 whitespace-nowrap text-muted-foreground"
  >
    <template v-if="!directory.length">{{ $t('widgets.allFolders') }}</template>
    <template v-for="crumb in crumbs" :key="crumb.path.join('/')">
      <span v-if="crumb.path.length > 1" aria-hidden="true">/</span>
      <Button
        v-if="crumb.navigable"
        type="button"
        variant="link"
        size="unset"
        :aria-label="
          $t(
            'widgets.goToFolder',
            { name: crumb.path.join(' / ') },
            { escapeParameter: false },
          )
        "
        class="min-w-0 shrink truncate px-1 text-xs font-normal hover:underline focus-visible:ring-inset"
        @keydown.stop
        @keydown.escape="emit('close')"
        @click="emit('navigate', crumb.path)"
      >
        {{ crumb.name }}
      </Button>
      <span
        v-else
        :class="
          cn(
            'min-w-0 shrink truncate px-1',
            crumb.path.length === directory.length && 'text-foreground',
          )
        "
        >{{ crumb.name }}</span
      >
    </template>
  </span>
</template>

<script setup lang="ts">
import { computed } from 'vue'

import Button from '@comfyorg/design-system/button/Button'
import { cn } from '@comfyorg/tailwind-utils'

const { directory, lockedDirectory, searchQuery } = defineProps<{
  directory: string[]
  lockedDirectory?: string[]
  searchQuery: string
}>()

const emit = defineEmits<{
  navigate: [path: string[]]
  close: []
}>()

const crumbs = computed(() =>
  directory.map((name, index) => {
    const path = directory.slice(0, index + 1)
    return {
      name,
      path,
      navigable:
        path.length < directory.length &&
        path.length >= (lockedDirectory?.length ?? 0) &&
        !searchQuery.trim(),
    }
  }),
)
</script>
