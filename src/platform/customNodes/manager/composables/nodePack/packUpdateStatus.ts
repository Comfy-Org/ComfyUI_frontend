import { compare, valid } from 'semver'

import type { useComfyManagerStore } from '@/platform/customNodes/manager/stores/comfyManagerStore'
import type { components } from '@/types/comfyRegistryTypes'

type NodePack = components['schemas']['Node']
type ComfyManagerStore = ReturnType<typeof useComfyManagerStore>

interface PackUpdateStatus {
  isInstalled: boolean
  installedVersion: string | undefined
  latestVersion: string | undefined
  isNightly: boolean
  isUpdateAvailable: boolean
}

export function isNightlyVersion(version: string | undefined): boolean {
  return !!version && !valid(version)
}

export function getPackUpdateStatus(
  pack: NodePack | undefined,
  managerStore: ComfyManagerStore,
): PackUpdateStatus {
  const isInstalled = managerStore.isPackInstalled(pack?.id)
  const installedVersion = managerStore.getInstalledPackVersion(pack?.id ?? '')
  const latestVersion = pack?.latest_version?.version
  const isNightly = isNightlyVersion(installedVersion)

  const isUpdateAvailable =
    isInstalled &&
    !isNightly &&
    !!installedVersion &&
    !!latestVersion &&
    !!valid(latestVersion) &&
    compare(latestVersion, installedVersion) > 0

  return {
    isInstalled,
    installedVersion,
    latestVersion,
    isNightly,
    isUpdateAvailable,
  }
}
