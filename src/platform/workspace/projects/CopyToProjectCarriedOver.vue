<template>
  <div class="grid grid-cols-2 gap-4">
    <div class="flex flex-col gap-2">
      <span class="font-semibold">{{ $t('projects.copy.copiedHeading') }}</span>
      <span class="flex items-center gap-2 text-muted-foreground">
        <i class="icon-[lucide--check]" aria-hidden="true" />
        {{ $t('projects.copy.theWorkflow') }}
      </span>
    </div>
    <div class="flex flex-col gap-2">
      <span class="font-semibold">{{
        $t('projects.copy.notCopiedHeading')
      }}</span>
      <span
        v-for="key in NOT_COPIED"
        :key
        class="flex items-center gap-2 text-muted-foreground"
      >
        <i class="icon-[lucide--minus]" aria-hidden="true" />
        {{ $t(key) }}
      </span>
    </div>
  </div>
</template>

<script setup lang="ts">
const NOT_COPIED = [
  'projects.copy.runs',
  'projects.copy.outputs',
  'projects.copy.shareLinks',
] as const
</script>
