<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import type { HiddenInputSection } from './hiddenInputSections'
import SectionWidgets from './SectionWidgets.vue'

const { sections, showLocateButton = false } = defineProps<{
  sections: HiddenInputSection[]
  showLocateButton?: boolean
}>()

const collapse = defineModel<boolean>('collapse', { default: false })

const { t } = useI18n()
</script>

<template>
  <SectionWidgets
    v-for="{ widgets, host } in sections"
    :key="`hidden-${host.id}`"
    v-model:collapse="collapse"
    data-testid="subgraph-hidden-inputs-section"
    :node="host"
    :host
    :label="
      showLocateButton
        ? t('rightSidePanel.hiddenOnNode', { node: host.title })
        : t('rightSidePanel.hiddenOnThisNode')
    "
    :widgets
    :show-locate-button
    class="border-b"
  />
</template>
