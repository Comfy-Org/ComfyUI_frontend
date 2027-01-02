<template>
  <Transition
    enter-active-class="transition-all duration-300 ease-in-out"
    enter-from-class="max-w-0 opacity-0 ml-0"
    enter-to-class="max-w-10 opacity-100 ml-2"
    leave-active-class="transition-all duration-300 ease-in-out"
    leave-from-class="max-w-10 opacity-100 ml-2"
    leave-to-class="max-w-0 opacity-0 ml-0"
  >
    <div
      v-if="show"
      data-slot="collapse-toggle-button"
      class="ml-2 flex items-center overflow-hidden"
    >
      <Button
        :tooltip="label"
        tooltip-side="bottom"
        :aria-label="label"
        variant="muted-textonly"
        size="icon-sm"
        class="size-8 shrink-0 hover:text-foreground"
        @click="isAllCollapsed = !isAllCollapsed"
      >
        <i
          :class="
            isAllCollapsed
              ? 'icon-[lucide--list-tree]'
              : 'icon-[lucide--list-collapse]'
          "
        />
      </Button>
    </div>
  </Transition>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import { computed } from 'vue'

const isAllCollapsed = defineModel<boolean>({ required: true })

const { show, expandLabel, collapseLabel } = defineProps<{
  show: boolean
  expandLabel: string
  collapseLabel: string
}>()

const label = computed(() =>
  isAllCollapsed.value ? expandLabel : collapseLabel,
)
</script>
