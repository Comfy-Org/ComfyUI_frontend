<template>
  <Button
    v-if="workspaceHomeUrl"
    as="a"
    :href="workspaceHomeUrl"
    variant="textonly"
    size="sm"
    icon="icon-[lucide--house]"
    class="no-drag shrink-0"
  >
    {{ $t('workspace.home') }}
  </Button>
</template>

<script setup lang="ts">
import {
  isWorkspaceId,
  withWorkspaceLink
} from '@comfyorg/account-core/workspaceLink'
import { computed } from 'vue'

import Button from '@comfyorg/design-system/button/Button'

import { getComfyWorkspaceOrigin } from '@/config/comfyApi'
import { isCloud } from '@/platform/distribution/types'
import { productLink } from '@/platform/links/productLink'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'

const workspaceOrigin = isCloud ? getComfyWorkspaceOrigin() : null
const workspaceStore = workspaceOrigin ? useTeamWorkspaceStore() : null
const workspaceHomeUrl = computed(() => {
  if (!workspaceOrigin || !workspaceStore) return null

  const href = productLink(workspaceOrigin, 'editor_header')
  const workspaceId = workspaceStore.activeWorkspaceId
  return workspaceId && isWorkspaceId(workspaceId)
    ? withWorkspaceLink(new URL(href), workspaceId).href
    : href
})
</script>
