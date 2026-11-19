<script setup lang="ts">
import { onMounted, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import Input from '@comfyorg/design-system/input/Input'

const query = defineModel<string>({ required: true })
const emit = defineEmits<{ close: [] }>()

const { t } = useI18n()
const input = useTemplateRef<InstanceType<typeof Input>>('input')
onMounted(() => input.value?.focus())
</script>

<template>
  <Input
    ref="input"
    v-model="query"
    type="search"
    :placeholder="t('agent.canvas.searchChats')"
    :aria-label="t('agent.canvas.searchChats')"
    data-testid="chat-search-field"
    class="h-8 px-3"
    @keydown.escape.stop="emit('close')"
  />
</template>
