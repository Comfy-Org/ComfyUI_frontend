<script setup lang="ts" generic="T">
import { onBeforeUnmount, ref, useTemplateRef, watchPostEffect } from 'vue'

import { cn } from '@comfyorg/tailwind-utils'

import { DraggableList, draggableItemClass } from '@/scripts/ui/draggableList'

const { class: className } = defineProps<{ class?: string }>()
const modelValue = defineModel<T[]>({ required: true })
const draggableList = ref<DraggableList>()
const draggableItems = useTemplateRef('draggableItems')

watchPostEffect(() => {
  void modelValue.value.length
  draggableList.value?.dispose()
  draggableList.value = undefined
  if (!draggableItems.value?.children?.length) return
  draggableList.value = new DraggableList(
    draggableItems.value,
    '.draggable-item'
  )
  draggableList.value.applyNewItemsOrder = function () {
    if (!this.draggableItem) return
    const { items, oldPosition } = this.getReorderedItems(this.draggableItem)
    const newPosition = items.indexOf(this.draggableItem)
    if (oldPosition === -1) return
    const itemList = [...modelValue.value]
    const [item] = itemList.splice(oldPosition, 1)
    itemList.splice(newPosition, 0, item)
    modelValue.value = itemList
  }
})

onBeforeUnmount(() => {
  draggableList.value?.dispose()
})
</script>
<template>
  <div
    ref="draggableItems"
    :data-draggable-ready="draggableList ? 'true' : undefined"
    :class="cn('mt-0.5 space-y-0.5 px-2 pb-2', className)"
  >
    <slot :drag-class="draggableItemClass" />
  </div>
</template>
