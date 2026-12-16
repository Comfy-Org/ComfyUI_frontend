<template>
  <div
    v-if="frames.isAvailable()"
    ref="root"
    role="group"
    :aria-labelledby="labelId"
    class="flex flex-col gap-2"
    data-testid="project-build-field"
  >
    <span :id="labelId" class="font-semibold">{{
      $t('projects.form.customBuild')
    }}</span>
    <p :id="hintId" class="m-0 text-muted-foreground">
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
        :aria-label="$t('projects.form.customBuildRemoveLabel')"
        @click="toggle(false)"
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
      :aria-describedby="hintId"
      @click="toggle(true)"
    >
      <i class="icon-[lucide--plus]" aria-hidden="true" />
      {{ $t('projects.form.customBuildAdd') }}
    </Button>
  </div>
</template>

<script setup lang="ts">
import { nextTick, useId, useTemplateRef } from 'vue'

import Button from '@comfyorg/design-system/button/Button'

import { usePlatformFrameStore } from '@/platform/workspace/platformFrame/platformFrameStore'

const { ownBuildsOnly, disabled = false } = defineProps<{
  ownBuildsOnly: boolean
  disabled?: boolean
}>()
const addBuild = defineModel<boolean>({ required: true })

const frames = usePlatformFrameStore()
const root = useTemplateRef<HTMLElement>('root')
const labelId = useId()
const hintId = useId()

async function toggle(value: boolean) {
  addBuild.value = value
  await nextTick()
  root.value?.querySelector('button')?.focus()
}
</script>
