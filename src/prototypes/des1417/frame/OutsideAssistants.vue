<template>
  <OutsideAssistantButton
    v-for="assistant in store.connected"
    :key="assistant.id"
    :assistant
  />
</template>

<script setup lang="ts">
import OutsideAssistantButton from './OutsideAssistantButton.vue'
import { useOutsideAssistantStore } from './outsideAssistantStore'

const store = useOutsideAssistantStore()
</script>
