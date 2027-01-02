<template>
  <div data-part="job-filter-tabs" class="min-w-0 flex-1 overflow-x-auto">
    <div class="inline-flex items-center gap-1 whitespace-nowrap">
      <Button
        v-for="tab in visibleJobTabs"
        :key="tab"
        :variant="selectedJobTab === tab ? 'secondary' : 'muted-textonly'"
        size="md"
        @click="$emit('update:selectedJobTab', tab)"
      >
        {{ t(jobTabLabelKeys[tab]) }}
      </Button>
    </div>
  </div>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import {
  getVisibleJobTabs,
  jobTabLabelKeys,
} from '@/platform/queue/composables/jobTabs'
import type { JobTab } from '@/platform/queue/composables/jobTabs'

const {
  selectedJobTab,
  hasFailedJobs,
  hasHeldJobs = false,
} = defineProps<{
  selectedJobTab: JobTab
  hasFailedJobs: boolean
  hasHeldJobs?: boolean
}>()

defineEmits<{
  (e: 'update:selectedJobTab', value: JobTab): void
}>()

const { t } = useI18n()

const visibleJobTabs = computed(() =>
  getVisibleJobTabs({ hasFailedJobs, hasHeldJobs }),
)
</script>
