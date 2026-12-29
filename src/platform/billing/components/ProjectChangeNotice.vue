<template>
  <div
    v-if="change && hasProjectChange(change)"
    class="flex flex-col gap-3 text-sm text-muted-foreground"
    data-testid="project-change-notice"
  >
    <template v-if="change.freezes_projects.length > 0">
      <p class="m-0">
        {{
          $t(
            'subscription.projectChange.freezesIntro',
            change.freezes_projects.length,
          )
        }}
      </p>
      <ul class="m-0 list-disc pl-5">
        <li v-for="project in change.freezes_projects" :key="project.id">
          {{ project.name }}
        </li>
      </ul>
      <p class="m-0">{{ $t('subscription.projectChange.freezesOutro') }}</p>
    </template>
    <template v-else>
      <p class="m-0">{{ $t('subscription.projectChange.limitIntro') }}</p>
      <p class="m-0">{{ $t('subscription.projectChange.limitBlocked') }}</p>
    </template>
  </div>
</template>

<script setup lang="ts">
import type { PlanProjectChange } from '@comfyorg/ingest-types'

import { hasProjectChange } from '@/platform/billing/utils/projectChange'

defineProps<{ change?: PlanProjectChange }>()
</script>
