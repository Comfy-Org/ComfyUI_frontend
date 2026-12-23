<template>
  <TooltipProvider>
    <router-view />
    <GlobalDialog />
    <SessionReconnecting v-if="isCloud" />
  </TooltipProvider>
  <div
    v-show="isLoading"
    data-testid="app-loading-overlay"
    class="fixed inset-0 z-blocking bg-black/10"
    :aria-busy="isLoading"
  />
</template>

<script setup lang="ts">
import TooltipProvider from '@comfyorg/design-system/tooltip/TooltipProvider'
import { useEventListener } from '@vueuse/core'
import { computed, markRaw, onMounted, provide, watch } from 'vue'

import GlobalDialog from '@/components/dialog/GlobalDialog.vue'
import { useAgentExtensionNotices } from '@/composables/useAgentExtensionNotices'
import config from '@/config'
import SessionReconnecting from '@/platform/auth/session/components/SessionReconnecting.vue'
import { useConflictDetection } from '@/platform/customNodes/manager/composables/useConflictDetection'
import { isCloud, isDesktop } from '@/platform/distribution/types'
import {
  reportPreloadError,
  reportPreloadErrorUnlessExtensionImport,
  reportResourceLoadError,
} from '@/platform/telemetry/assetLoadErrorReporting'
import { AskAgentPortKey } from '@/platform/workflowErrors/askAgentPort'
import '@/scripts/app'
import { useProjectSelectionEffects } from '@/platform/workspace/projects/useProjectSelectionEffects'
import { useApp } from '@/scripts/appInstance'
import { createExtensionDialogService } from '@/services/extensionDialogService'
import { useWorkspaceStore } from '@/stores/workspaceStore'
import { electronAPI } from '@/utils/envUtil'
import {
  isAppChunkLoadFailure,
  parsePreloadError,
} from '@/utils/preloadErrorUtil'
import { createAskAgentPort } from '@/workbench/extensions/agent/composables/agent/createAskAgentPort'

provide(AskAgentPortKey, createAskAgentPort())
const workspaceStore = useWorkspaceStore()
useApp().extensionManager = Object.assign(workspaceStore, {
  dialog: markRaw(createExtensionDialogService()),
})

const conflictDetection = useConflictDetection()
useAgentExtensionNotices()
if (isCloud) useProjectSelectionEffects()
const isLoading = computed<boolean>(() => workspaceStore.spinner)

watch(
  isLoading,
  (loading, prevLoading) => {
    if (prevLoading && !loading) {
      document.getElementById('splash-loader')?.remove()
    }
  },
  { flush: 'post' },
)

const showContextMenu = (event: MouseEvent) => {
  const { target } = event
  switch (true) {
    case target instanceof HTMLTextAreaElement:
    case target instanceof HTMLInputElement && target.type === 'text':
      electronAPI()?.showContextMenu({ type: 'text' })
      return
  }
}

onMounted(() => {
  window['__COMFYUI_FRONTEND_VERSION__'] = config.app_version

  if (isDesktop) {
    document.addEventListener('contextmenu', showContextMenu)
  }

  useEventListener(window, 'vite:preloadError', (event) => {
    const preloadError = parsePreloadError(event.payload)
    if (preloadError.url === null) {
      reportPreloadErrorUnlessExtensionImport(event.payload)
      return
    }
    if (!isAppChunkLoadFailure(preloadError)) event.preventDefault()
    reportPreloadError(event.payload)
  })

  if (__DISTRIBUTION__ !== 'localhost') {
    window.addEventListener(
      'error',
      (event) => {
        const target = event.target
        if (target instanceof HTMLScriptElement) {
          reportResourceLoadError(target.src, 'script')
        } else if (
          target instanceof HTMLLinkElement &&
          target.rel === 'stylesheet'
        ) {
          reportResourceLoadError(target.href, 'link')
        }
      },
      true,
    )
  }

  void conflictDetection.initializeConflictDetection()
})
</script>
