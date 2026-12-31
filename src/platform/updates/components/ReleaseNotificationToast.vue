<template>
  <div v-if="shouldShow" class="release-toast-popup">
    <NotificationPopup
      icon="icon-[lucide--rocket]"
      :title="$t('releaseToast.newVersionAvailable')"
      :subtitle="latestRelease?.version"
      :position
      class="max-w-[calc(100%-var(--sidebar-default-connected-width)-var(--workspace-inset-right,0px)-2rem)] data-[position=bottom-left]:left-[calc(var(--sidebar-default-connected-width)+1rem)] data-[position=bottom-right]:right-[calc(var(--sidebar-default-connected-width)+var(--workspace-inset-right,0px)+1rem)] supports-[left:anchor(--a_left)]:max-w-[calc(anchor-size(--graph-canvas-panel_width,100%)-2rem)] supports-[left:anchor(--a_left)]:data-[position=bottom-left]:left-[calc(anchor(--graph-canvas-panel_left,var(--sidebar-default-connected-width))+1rem)] supports-[left:anchor(--a_left)]:data-[position=bottom-right]:right-[calc(anchor(--graph-canvas-panel_right,calc(var(--sidebar-default-connected-width)+var(--workspace-inset-right,0px)))+1rem)]"
    >
      <SanitizedHtml
        class="pl-14 text-sm leading-[1.21] font-normal text-muted-foreground"
        :html="formattedContent"
      />

      <template #footer-start>
        <a
          class="flex items-center gap-2 py-1 text-sm font-normal text-muted-foreground hover:text-foreground"
          :href="changelogUrl"
          target="_blank"
          rel="noopener noreferrer"
          @click="handleLearnMore"
        >
          <i class="icon-[lucide--external-link]"></i>
          {{ $t('releaseToast.whatsNew') }}
        </a>
      </template>

      <template #footer-end>
        <Button
          variant="link"
          size="unset"
          class="h-6 px-0 font-normal"
          @click="handleSkip"
        >
          {{ $t('releaseToast.skip') }}
        </Button>
        <Button
          variant="secondary"
          size="lg"
          class="font-normal"
          @click="handleUpdate"
        >
          {{ $t('releaseToast.update') }}
        </Button>
      </template>
    </NotificationPopup>
  </div>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import NotificationPopup from '@comfyorg/design-system/common/NotificationPopup'
import SanitizedHtml from '@comfyorg/design-system/common/SanitizedHtml'
import { default as DOMPurify } from 'dompurify'
import { computed, nextTick, onMounted, onScopeDispose, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useErrorHandling } from '@/composables/useErrorHandling'
import { useExternalLink } from '@/composables/useExternalLink'
import { isDesktop } from '@/platform/distribution/types'
import { useCommandStore } from '@/platform/keybindings/commandStore'
import {
  defaultUpdateToastDeliveryDeps,
  gateUpdateToastDelivery,
} from '@/platform/messaging/updateToastDelivery'
import type { ReleaseNote } from '@/platform/updates/common/releaseService'
import { useReleaseStore } from '@/platform/updates/common/releaseStore'
import { formatVersionAnchor } from '@/utils/formatUtil'
import { renderMarkdownToHtml } from '@/utils/markdownRendererUtil'

const { position = 'bottom-left', isVisible = true } = defineProps<{
  position?: 'bottom-left' | 'bottom-right'
  isVisible?: boolean
}>()

const { buildDocsUrl } = useExternalLink()
const { toastErrorHandler } = useErrorHandling()
const releaseStore = useReleaseStore()
const { t } = useI18n()

// Local state for dismissed status
const isDismissed = ref(false)

// Get latest release from store
const latestRelease = computed<ReleaseNote | null>(() => {
  return releaseStore.recentRelease
})

const hasShown = ref(false)

const wantedVersion = computed(() =>
  releaseStore.shouldShowToast &&
  !isDismissed.value &&
  (isVisible || hasShown.value)
    ? (latestRelease.value?.version ?? null)
    : null,
)

const delivery = gateUpdateToastDelivery(
  wantedVersion,
  defaultUpdateToastDeliveryDeps(),
)
onScopeDispose(delivery.stop)

const shouldShow = computed(
  () =>
    wantedVersion.value !== null &&
    delivery.allowed.value === wantedVersion.value &&
    isVisible,
)

watch(
  shouldShow,
  async (visible) => {
    if (!visible) return
    hasShown.value = true
    await nextTick()
    delivery.confirmShown()
  },
  { immediate: true },
)

// Generate changelog URL with version anchor (language-aware)
const changelogUrl = computed(() => {
  const changelogBaseUrl = buildDocsUrl('/changelog', {
    campaign: 'release_notification',
    includeLocale: true,
  })
  if (latestRelease.value?.version) {
    const versionAnchor = formatVersionAnchor(latestRelease.value.version)
    return `${changelogBaseUrl}#${versionAnchor}`
  }
  return changelogBaseUrl
})

const formattedContent = computed(() => {
  if (!latestRelease.value?.content) {
    return DOMPurify.sanitize(`<p>${t('releaseToast.description')}</p>`)
  }

  try {
    const markdown = latestRelease.value.content
    // Remove the h1 title line and images for toast mode
    const contentWithoutTitle = markdown.replace(/^# .+$/m, '')
    const contentWithoutImages = contentWithoutTitle.replace(
      /!\[.*?\]\(.*?\)/g,
      '',
    )

    // Check if there's meaningful content left after cleanup
    const trimmedContent = contentWithoutImages.trim()
    if (!trimmedContent || trimmedContent.replace(/\s+/g, '') === '') {
      return DOMPurify.sanitize(`<p>${t('releaseToast.description')}</p>`)
    }

    // renderMarkdownToHtml already sanitizes with DOMPurify, so this is safe
    return renderMarkdownToHtml(contentWithoutImages)
  } catch (error) {
    console.error('Error parsing markdown:', error)
    // Fallback to plain text with line breaks - sanitize the HTML we create
    const fallbackContent = latestRelease.value.content.replace(/\n/g, '<br>')
    return fallbackContent.trim()
      ? DOMPurify.sanitize(fallbackContent)
      : DOMPurify.sanitize(`<p>${t('releaseToast.description')}</p>`)
  }
})

// Auto-hide timer
let hideTimer: ReturnType<typeof setTimeout> | null = null

const startAutoHide = () => {
  if (hideTimer) clearTimeout(hideTimer)
  hideTimer = setTimeout(() => {
    hideToast()
  }, 8000) // 8 second auto-hide
}

const clearAutoHide = () => {
  if (hideTimer) {
    clearTimeout(hideTimer)
    hideTimer = null
  }
}

const hideToast = () => {
  isDismissed.value = true
  clearAutoHide()
}

const dismissToast = () => {
  delivery.dismiss()
  hideToast()
}

const handleSkip = () => {
  if (latestRelease.value) {
    releaseStore.handleSkipRelease(latestRelease.value.version)
  }
  dismissToast()
}

const handleLearnMore = () => {
  if (latestRelease.value) {
    releaseStore.handleShowChangelog(
      latestRelease.value.version,
      'release_toast',
    )
  }
  dismissToast()
}

const handleUpdate = async () => {
  if (latestRelease.value) {
    releaseStore.handleUpdateClicked(latestRelease.value.version)
  }
  dismissToast()
  if (isDesktop) {
    try {
      await useCommandStore().execute('Comfy-Desktop.CheckForUpdates')
    } catch (error) {
      toastErrorHandler(error)
    }
    return
  }

  window.open(
    buildDocsUrl('/installation/update_comfyui', {
      campaign: 'release_notification',
      includeLocale: true,
    }),
    '_blank',
  )
}

watch(
  () => (shouldShow.value ? latestRelease.value?.version : undefined),
  (version) => {
    if (version) {
      releaseStore.reportSurfaceShown('release_toast', version)
      startAutoHide()
    } else {
      clearAutoHide()
    }
  },
  { immediate: true },
)

// Initialize on mount
onMounted(async () => {
  // Fetch releases if not already loaded
  if (!releaseStore.releases.length) {
    await releaseStore.fetchReleases()
  }
})

// Expose methods for testing
defineExpose({
  handleSkip,
  handleLearnMore,
  handleUpdate,
})
</script>
