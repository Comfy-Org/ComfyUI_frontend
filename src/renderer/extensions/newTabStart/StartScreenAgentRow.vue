<template>
  <StartScreenResultRow
    plain
    :active
    :busy
    data-testid="new-tab-start-ask-agent-row"
    @hover="emit('hover')"
    @select="emit('select')"
  >
    <template #leading>
      <i class="icon-[lucide--astroid]" />
    </template>
    <template #title>
      <i18n-t
        keypath="newTabStart.askTheAgentAbout"
        tag="span"
        class="text-muted-foreground group-data-active/row:text-foreground"
      >
        <template #query>
          <span class="text-foreground">{{ query }}</span>
        </template>
      </i18n-t>
    </template>
  </StartScreenResultRow>
</template>

<script setup lang="ts">
import StartScreenResultRow from './StartScreenResultRow.vue'

const {
  query,
  active = false,
  busy = false
} = defineProps<{
  query: string
  active?: boolean
  busy?: boolean
}>()

const emit = defineEmits<{ select: []; hover: [] }>()
</script>
