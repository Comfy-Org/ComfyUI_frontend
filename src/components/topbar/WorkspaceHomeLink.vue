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
import Button from '@comfyorg/design-system/button/Button'

import {
  getComfyWorkspaceOrigin,
  PROD_WORKSPACE_ORIGIN
} from '@/config/comfyApi'
import { isCloud } from '@/platform/distribution/types'
import { productLink } from '@/platform/links/productLink'

const workspaceHomeUrl = isCloud
  ? productLink(
      getComfyWorkspaceOrigin() ?? PROD_WORKSPACE_ORIGIN,
      'workspace_home'
    )
  : null
</script>
