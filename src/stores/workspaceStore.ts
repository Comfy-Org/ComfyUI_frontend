import type { Settings } from '@comfyorg/settings-core/types'
import { reportError } from '@comfyorg/telemetry/reportError'
import { useEventListener } from '@vueuse/core'
import { defineStore } from 'pinia'
import { computed, ref } from 'vue'

import { useToast } from '@/components/ui/toast/toastStore'
import { useApiKeyAuthStore } from '@/platform/auth/stores/apiKeyAuthStore'
import { useAuthStore } from '@/platform/auth/stores/authStore'
import { useCommandStore } from '@/platform/keybindings/commandStore'
import { useQueueSettingsStore } from '@/platform/queue/stores/queueSettingsStore'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useLegacyColorPaletteService } from '@/platform/theme/themeService'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import type {
  SidebarTabExtension,
  ToastManager,
  ToastMessageOptions,
} from '@/types/extensionTypes'
import { renderMarkdownToHtml } from '@/utils/markdownRendererUtil'

import { useExecutionErrorStore } from './executionErrorStore'
import { useBottomPanelStore } from './workspace/bottomPanelStore'
import { useSidebarTabStore } from './workspace/sidebarTabStore'

const legacySeverityKinds = new Map<
  string,
  'error' | 'info' | 'success' | 'warning'
>([
  ['contrast', 'info'],
  ['error', 'error'],
  ['info', 'info'],
  ['secondary', 'info'],
  ['success', 'success'],
  ['warn', 'warning'],
  ['warning', 'warning'],
])

function workspaceStoreSetup() {
  const spinner = ref(false)
  const shiftDown = ref(false)
  function syncShiftDown(event: { shiftKey: boolean }) {
    shiftDown.value = event.shiftKey
  }
  function clearShiftDown() {
    shiftDown.value = false
  }
  useEventListener(window, ['keydown', 'keyup'], syncShiftDown, {
    passive: true,
  })
  useEventListener(
    window,
    ['pointerdown', 'pointermove', 'pointerup'],
    syncShiftDown,
    { capture: true, passive: true },
  )
  useEventListener(window, 'blur', clearShiftDown, { passive: true })
  const focusMode = ref(false)

  const toastStore = useToast()
  let reportedWarningSeverity = false
  function reportWarningSeverity() {
    if (reportedWarningSeverity) return
    reportedWarningSeverity = true
    reportError(new Error('toast.add received severity "warning"'), {
      surface: 'platform',
      errorType: 'deprecated_toast_warning_severity',
      level: 'warning',
    })
  }
  const toast: ToastManager = {
    add: (message: ToastMessageOptions) => {
      const severity: string = message.severity ?? 'info'
      if (severity === 'warning') reportWarningSeverity()
      const kind = legacySeverityKinds.get(severity)
      if (!kind) {
        console.error(`toast.add: unsupported severity "${severity}"`)
        return
      }
      toastStore[kind](message.summary ?? message.detail ?? '', {
        closable: message.closable,
        description: message.summary === undefined ? undefined : message.detail,
        duration: message.life || undefined,
      })
    },
    addAlert: (message) => toastStore.warning(message),
    dismiss: toastStore.dismiss,
    dismissAll: toastStore.dismissAll,
    error: toastStore.error,
    info: toastStore.info,
    loading: toastStore.loading,
    success: toastStore.success,
    warning: toastStore.warning,
  }
  const queueSettings = computed(() => useQueueSettingsStore())
  const command = computed(() => ({
    commands: useCommandStore().commands,
    execute: useCommandStore().execute,
  }))
  const sidebarTab = computed(() => useSidebarTabStore())
  const setting = computed(() => ({
    settings: useSettingStore().settingsById,
    // oxlint-disable-next-line typescript/no-unnecessary-type-parameters
    get: <T = unknown>(key: string): T | undefined =>
      useSettingStore().get(key as keyof Settings) as T | undefined,
    set: (key: string, value: unknown) =>
      useSettingStore().set(
        key as keyof Settings,
        value as Settings[keyof Settings],
      ),
  }))
  const workflow = computed(() => useWorkflowStore())
  const colorPalette = useLegacyColorPaletteService()
  const bottomPanel = useBottomPanelStore()

  const authStore = useAuthStore()
  const apiKeyStore = useApiKeyAuthStore()

  const isApiKeyLogin = computed(() => apiKeyStore.isAuthenticated)
  const isLoggedIn = computed(
    () => isApiKeyLogin.value || authStore.isAuthenticated,
  )
  const partialUserStore = {
    isLoggedIn,
  }

  function registerSidebarTab(tab: SidebarTabExtension) {
    sidebarTab.value.registerSidebarTab(tab)
  }

  function registerSidebarTabForExtension(
    tab: SidebarTabExtension,
    extensionName: string,
  ) {
    sidebarTab.value.registerSidebarTab(tab, undefined, extensionName)
  }

  function unregisterSidebarTab(id: string) {
    sidebarTab.value.unregisterSidebarTab(id)
  }

  function getSidebarTabs(): SidebarTabExtension[] {
    return sidebarTab.value.sidebarTabs
  }

  const executionErrorStore = useExecutionErrorStore()
  const canvasStore = useCanvasStore()

  return {
    spinner,
    shiftDown,
    focusMode,
    toggleFocusMode: () => {
      focusMode.value = !focusMode.value
    },
    toast,
    queueSettings,
    command,
    sidebarTab,
    setting,
    workflow,
    colorPalette,
    bottomPanel,
    user: partialUserStore,

    lastNodeErrors: computed(() =>
      canvasStore.rootGraphId
        ? executionErrorStore.nodeErrorsFor(canvasStore.rootGraphId)
        : null,
    ),
    lastExecutionError: computed(() =>
      canvasStore.rootGraphId
        ? executionErrorStore.executionErrorFor(canvasStore.rootGraphId)
        : null,
    ),

    registerSidebarTab,
    registerSidebarTabForExtension,
    unregisterSidebarTab,
    getSidebarTabs,
    renderMarkdownToHtml,
  }
}

export const useWorkspaceStore = defineStore('workspace', workspaceStoreSetup)
