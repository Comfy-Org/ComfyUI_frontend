<template>
  <CardContainer
    size="auto"
    variant="ghost"
    rounded="lg"
    role="button"
    tabindex="0"
    :aria-label="title"
    :class="
      cn(
        // Hover muted/50 was picked for light-mode contrast; accent/60 barely shows there.
        'min-w-0 gap-2 hover:bg-muted/50 focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none',
        highlighted && 'bg-secondary'
      )
    "
    @click="emit('select')"
    @keydown.enter.prevent="emit('select')"
    @keydown.space.prevent="emit('select')"
  >
    <template #top>
      <CardTop
        :ratio="cards === 'large' ? 'square' : 'landscape'"
        :class="
          cn(
            'flex items-center justify-center rounded-md border border-dashed border-border',
            highlighted && 'border-ring'
          )
        "
      >
        <i
          :class="cn(icon, 'size-5 text-muted-foreground')"
          aria-hidden="true"
        />
      </CardTop>
    </template>
    <template #bottom>
      <CardBottom :full-height="false" class="flex min-w-0 flex-col gap-1">
        <span class="truncate text-sm font-medium">{{ title }}</span>
        <span class="truncate text-xs text-muted-foreground">
          {{ subtitle }}
        </span>
      </CardBottom>
    </template>
  </CardContainer>
</template>

<script setup lang="ts">
import { cn } from '@comfyorg/tailwind-utils'

import CardBottom from '@comfyorg/design-system/content-card/CardBottom'
import CardContainer from '@comfyorg/design-system/content-card/CardContainer'
import CardTop from '@comfyorg/design-system/content-card/CardTop'

import { usePrototypeStates } from './prototype/prototypeStates'

const {
  icon,
  title,
  subtitle,
  highlighted = false
} = defineProps<{
  icon: string
  title: string
  subtitle: string
  highlighted?: boolean
}>()

const emit = defineEmits<{ select: [] }>()

const { cards } = usePrototypeStates()
</script>
