<template>
  <TooltipProvider>
    <router-view />
    <GlobalDialog />
    <SessionReconnecting v-if="isCloud" />
  </TooltipProvider>
  <component :is="editorRuntime.host" v-if="editorRuntime" />
</template>

<script setup lang="ts">
import { useEventListener } from '@vueuse/core'
import { onMounted } from 'vue'

import GlobalDialog from '@/components/dialog/GlobalDialog.vue'
import config from '@/config'
import { useEditorRuntime } from '@/core/bootstrap/editorRuntimeLoader'
import TooltipProvider from '@comfyorg/design-system/tooltip/TooltipProvider'
import SessionReconnecting from '@/platform/auth/session/components/SessionReconnecting.vue'
import { isCloud, isDesktop } from '@/platform/distribution/types'
import {
  reportPreloadError,
  reportPreloadErrorUnlessExtensionImport,
  reportResourceLoadError
} from '@/platform/telemetry/assetLoadErrorReporting'
import { electronAPI } from '@/utils/envUtil'
import {
  isAppChunkLoadFailure,
  parsePreloadError
} from '@/utils/preloadErrorUtil'

const editorRuntime = useEditorRuntime()

const showContextMenu = (event: MouseEvent) => {
  const { target } = event
  switch (true) {
    case target instanceof HTMLTextAreaElement:
    case target instanceof HTMLInputElement && target.type === 'text':
      // TODO: Context input menu explicitly for text input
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
      true
    )
  }
})
</script>
