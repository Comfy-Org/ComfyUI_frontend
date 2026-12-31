import { installTouchPointerGuards } from '@/extensions/core/touchPointerGuards'
import { bootstrapTracer } from '@/platform/bootstrap/bootstrapTracer'
import {
  getExtensionPath,
  getExtensionSourcePath,
  loadCustomNodeScripts,
  shouldLoadCustomNodeScript,
} from '@/platform/customNodes/customNodeScripts'
import { askCpuServer } from '@/platform/customNodes/lateLoading/cpuServerStep'
import { lateLoadingApplies } from '@/platform/customNodes/lateLoading/lateLoading'
import { isSafeExtensionBootActive } from '@/platform/customNodes/safeExtensionBoot'
import { useExtensionStore } from '@/platform/extensions/stores/extensionStore'
import { useSettingStore } from '@/platform/settings/settingStore'
import { api } from '@/scripts/api'
import { installErrorNodeWidgets } from '@/scripts/errorNodeWidgets'

/**
 * Registers the core extensions, then loads the custom node scripts the backend serves.
 * Late custom nodes stop turning on when `signal` aborts.
 */
export async function loadExtensions(
  signal: AbortSignal = new AbortController().signal,
) {
  const extensionStore = useExtensionStore()
  const settingStore = useSettingStore()
  extensionStore.loadDisabledExtensionNames(
    settingStore.get('Comfy.Extension.Disabled'),
  )
  const disabledExtensionPaths = settingStore.get(
    'Comfy.Extension.DisabledPacks',
  )
  const disableAllCustomExtensions = isSafeExtensionBootActive()

  const firstCpuServerReading = lateLoadingApplies()
    ? askCpuServer()
    : undefined
  const isCloudBuild = __DISTRIBUTION__ === 'cloud'
  const extensions = isCloudBuild
    ? await api.getExtensions()
    : await api.getExtensions({ contentScoped: true })
  const getSettingsPath = isCloudBuild
    ? getExtensionSourcePath
    : getExtensionPath
  extensionStore.loadExtensionPaths(
    extensions
      .filter((extension) =>
        shouldLoadCustomNodeScript(extension, { isCloudBuild }),
      )
      .flatMap((extension) => {
        const extensionPath = getSettingsPath(extension)
        return extensionPath === undefined ? [] : [extensionPath]
      }),
    disabledExtensionPaths,
  )
  installErrorNodeWidgets()
  installTouchPointerGuards()
  await bootstrapTracer.settle('bootstrap/extensions-load-core', async () => {
    const { registerCoreExtensions } = await import('@/extensions/core/index')
    await registerCoreExtensions()
  })
  extensionStore.captureCoreExtensions()
  settingStore.deferExtensionSettingCallbacks(signal)
  await loadCustomNodeScripts(extensions, signal, firstCpuServerReading, {
    disabledExtensionPaths,
    disableAllCustomExtensions,
  })
  // Alias persistence is rollback bookkeeping for a later boot. Never hold
  // startup open on the settings endpoint just to refresh those aliases.
  void extensionStore.refreshDisabledExtensionPathAliases()
}
