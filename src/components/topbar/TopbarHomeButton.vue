<template>
  <div
    v-if="homeUrl"
    class="flex w-(--sidebar-default-connected-width) shrink-0 justify-center border-r border-transparent"
  >
    <Button
      as="a"
      :href="homeUrl"
      variant="textonly"
      size="unset"
      class="no-drag h-8 rounded-lg px-2"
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

const workspaceOrigin = getComfyWorkspaceOrigin()
const homeUrl = workspaceOrigin && productLink(workspaceOrigin, 'topbar_home')
</script>
