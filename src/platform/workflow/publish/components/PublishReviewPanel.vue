<template>
  <div class="flex w-80 flex-col gap-4 p-4" data-testid="publish-review">
    <div class="flex flex-col gap-1">
      <h3 class="my-0 text-sm font-semibold">
        {{ $t('publishPrototype.reviewTitle', { workspace }) }}
      </h3>
      <p class="my-0 text-xs/5 text-muted-foreground">
        {{ $t('publishPrototype.reviewBody', { workspace }) }}
      </p>
    </div>
    <dl class="my-0 flex flex-col gap-2 text-xs">
      <div
        v-for="row in rows"
        :key="row.label"
        class="flex items-center justify-between"
      >
        <dt class="text-muted-foreground">{{ row.label }}</dt>
        <dd class="m-0">{{ row.value }}</dd>
      </div>
    </dl>
    <label class="flex cursor-pointer items-center justify-between gap-3">
      <span class="text-xs">{{ $t('publishPrototype.runLocally') }}</span>
      <Switch v-model="shareLocally" />
    </label>
    <div class="flex justify-end gap-2">
      <Button variant="muted-textonly" size="md" @click="emit('cancel')">
        {{ $t('publishPrototype.cancel') }}
      </Button>
      <Button
        variant="inverted"
        size="md"
        data-testid="publish-confirm"
        @click="emit('publish', shareLocally)"
      >
        {{ publishLabel }}
      </Button>
    </div>
  </div>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import Switch from '@comfyorg/design-system/switch/Switch'
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

const SAMPLE = { nodes: 11, models: 24, sizeGb: 38 }

const { workspace, publishLabel } = defineProps<{
  workspace: string
  publishLabel: string
}>()

const emit = defineEmits<{ publish: [shareLocally: boolean]; cancel: [] }>()

const { t } = useI18n()
const shareLocally = ref(false)

const rows = computed(() => [
  { label: t('publishPrototype.customNodes'), value: String(SAMPLE.nodes) },
  { label: t('publishPrototype.models'), value: String(SAMPLE.models) },
  {
    label: t('publishPrototype.size'),
    value: t('publishPrototype.sizeValue', { size: SAMPLE.sizeGb })
  }
])
</script>
