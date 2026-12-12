<template>
  <div
    v-if="homeUrl"
    class="flex w-(--sidebar-default-connected-width) shrink-0 items-center self-stretch border-r border-border/50 px-0.5"
  >
    <Button
      as="a"
      :href="homeUrl"
      target="_blank"
      :rel="platformLinkRel()"
      variant="muted-textonly"
      size="unset"
      class="no-drag h-8 w-full rounded-lg px-2 hover:text-foreground"
      :tooltip="$t('g.home')"
      tooltip-side="bottom"
      :aria-label="$t('g.home')"
      icon="icon-[lucide--house]"
    />
  </div>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import { getComfyWorkspaceOrigin } from '@/config/comfyApi'
import { productLink } from '@/platform/links/productLink'
import { platformLinkRel } from '@/platform/workspace/utils/platformLink'

const workspaceOrigin = getComfyWorkspaceOrigin()
const homeUrl = workspaceOrigin && productLink(workspaceOrigin, 'topbar_home')
</script>
