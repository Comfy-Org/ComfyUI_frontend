<template>
  <div
    v-if="frames.isAvailable()"
    class="flex flex-col gap-2"
    data-testid="project-build-field"
  >
    <span class="font-semibold">{{ $t('projects.form.customBuild') }}</span>
    <p class="m-0 text-muted-foreground">
      {{
        ownBuildsOnly
          ? $t('projects.form.customBuildOwnHint')
          : $t('projects.form.customBuildCloudHint')
      }}
    </p>
    <div v-if="addBuild" class="flex items-center gap-2">
      <span class="min-w-0 flex-1">{{
        $t('projects.form.customBuildPending')
      }}</span>
      <Button
        variant="muted-textonly"
        size="sm"
        :disabled
        @click="addBuild = false"
      >
        {{ $t('projects.form.customBuildRemove') }}
      </Button>
    </div>
    <Button
      v-else
      class="self-start"
      variant="secondary"
      size="sm"
      :disabled
      @click="addBuild = true"
    >
      <i class="icon-[lucide--plus]" aria-hidden="true" />
      {{ $t('projects.form.customBuildAdd') }}
    </Button>
  </div>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'

import { usePlatformFrameStore } from '@/platform/workspace/platformFrame/platformFrameStore'

const { ownBuildsOnly, disabled = false } = defineProps<{
  ownBuildsOnly: boolean
  disabled?: boolean
}>()
const addBuild = defineModel<boolean>({ required: true })

const frames = usePlatformFrameStore()
</script>
