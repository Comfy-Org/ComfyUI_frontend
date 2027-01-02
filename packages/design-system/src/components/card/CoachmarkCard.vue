<template>
  <div
    data-slot="coachmark-card"
    class="flex w-full flex-col items-start justify-center gap-3 rounded-2xl bg-secondary p-4 drop-shadow-md"
  >
    <div
      v-if="image || $slots.image"
      class="flex h-[146px] flex-col items-start justify-center gap-4 self-stretch overflow-hidden rounded-xl bg-background"
    >
      <slot name="image">
        <img v-if="image" :src="image" alt="" class="size-full object-cover" />
      </slot>
    </div>
    <div class="flex flex-col items-end justify-end gap-6 self-stretch">
      <div class="flex flex-col items-start gap-2 self-stretch text-foreground">
        <p v-if="subtitle" :id="subtitleId" class="m-0 text-xs/normal">
          {{ subtitle }}
        </p>
        <h3 :id="titleId" class="m-0 text-base/normal font-semibold">
          {{ title }}
        </h3>
        <p :id="messageId" class="m-0 text-sm/normal text-muted-foreground">
          {{ message }}
        </p>
      </div>
      <div v-if="$slots.actions" class="flex w-full items-center gap-3">
        <slot name="actions" />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
const { title, titleId, message, subtitle, subtitleId, image, messageId } =
  defineProps<{
    title: string
    titleId?: string
    message: string
    subtitle?: string
    subtitleId?: string
    image?: string
    messageId?: string
  }>()
</script>
