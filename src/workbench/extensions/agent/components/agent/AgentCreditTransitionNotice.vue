<script setup lang="ts">
import { onMounted } from 'vue'

import Notice from '@comfyorg/design-system/notice/Notice'

const emit = defineEmits<{ dismiss: []; shown: [] }>()

onMounted(() => emit('shown'))
</script>

<template>
  <Notice
    band="warning"
    role="status"
    aria-live="polite"
    dismissible
    :dismiss-label="$t('agent.dismiss')"
    @dismiss="emit('dismiss')"
  >
    {{ $t('agent.creditTransitionNotice') }}
  </Notice>
</template>
