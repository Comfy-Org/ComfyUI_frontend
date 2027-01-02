<script setup lang="ts">
import { onUnmounted, shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'

import C16Owner from './C16Owner.vue'
import type { Bound } from './scope'
import { openOwner } from './session'

const { t } = useI18n()
const page = new AbortController()
const owner = shallowRef<Bound | null>()
onUnmounted(() => page.abort())
void openOwner(page.signal).then((verified) => {
  if (!page.signal.aborted) owner.value = verified ?? null
  if (!verified) page.abort()
})
</script>
<template>
  <C16Owner v-if="owner" :owner />
  <p v-else role="status">
    {{ t(owner === null ? 'c16.denied' : 'c16.checking') }}
  </p>
</template>
