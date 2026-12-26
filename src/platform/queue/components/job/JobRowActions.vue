<template>
  <template v-if="showTouchActions">
    <Button
      v-if="canResume"
      variant="muted-textonly"
      size="sm"
      class="max-sm:h-11"
      @click.stop="emit('resume')"
    >
      {{ t('queue.held.resume') }}
    </Button>
    <Button
      v-else-if="completed"
      variant="textonly"
      size="sm"
      class="max-sm:h-11"
      @click.stop="emit('view')"
    >
      {{ t('menuLabels.View') }}
    </Button>
    <Button
      variant="muted-textonly"
      size="icon"
      class="max-sm:size-11"
      :aria-label="t('g.details')"
      @click.stop="emit('details')"
    >
      <i class="icon-[lucide--info]" />
    </Button>
    <Button
      variant="secondary"
      size="icon"
      class="max-sm:size-11"
      :aria-label="t('g.more')"
      @click.stop="emit('menu', $event)"
    >
      <i class="icon-[lucide--ellipsis]" />
    </Button>
  </template>
  <template v-else>
    <Button
      v-if="cancelable"
      variant="destructive"
      size="icon"
      :aria-label="t('g.cancel')"
      @click.stop="emit('cancel')"
    >
      <i class="icon-[lucide--x]" />
    </Button>
    <Button
      v-else-if="failedDeletable"
      variant="destructive"
      size="icon"
      :aria-label="t('g.delete')"
      @click.stop="emit('delete')"
    >
      <i class="icon-[lucide--trash-2]" />
    </Button>
    <Button
      v-else-if="canResume"
      variant="muted-textonly"
      size="sm"
      @click.stop="emit('resume')"
    >
      {{ t('queue.held.resume') }}
    </Button>
    <Button
      v-else-if="completed"
      variant="textonly"
      size="sm"
      @click.stop="emit('view')"
    >
      {{ t('menuLabels.View') }}
    </Button>
    <Button
      variant="secondary"
      size="icon"
      :aria-label="t('g.more')"
      @click.stop="emit('menu', $event)"
    >
      <i class="icon-[lucide--ellipsis]" />
    </Button>
  </template>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import { useI18n } from 'vue-i18n'

defineProps<{
  showTouchActions?: boolean
  cancelable: boolean
  failedDeletable: boolean
  canResume?: boolean
  completed: boolean
}>()

const emit = defineEmits<{
  details: []
  cancel: []
  delete: []
  resume: []
  view: []
  menu: [event: MouseEvent]
}>()

const { t } = useI18n()
</script>
