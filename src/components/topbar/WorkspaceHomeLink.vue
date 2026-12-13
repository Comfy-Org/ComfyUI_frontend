<template>
  <div
    v-if="workspaceHomeUrl"
    class="flex w-(--sidebar-default-connected-width,3.5rem) shrink-0 items-center self-stretch border-r border-border/50 px-0.5"
  >
    <Button
      as="a"
      :href="workspaceHomeUrl"
      target="_blank"
      :rel="platformLinkRel()"
      variant="muted-textonly"
      size="unset"
      class="no-drag h-8 w-full rounded-lg px-2 hover:text-foreground"
      :tooltip="$t('workspace.home')"
      tooltip-side="bottom"
      :aria-label="$t('workspace.home')"
      icon="icon-[lucide--house]"
    />
  </div>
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
import { platformLinkRel } from '@/platform/workspace/utils/platformLink'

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
