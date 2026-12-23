import { until } from '@vueuse/core'
import { find } from 'es-toolkit/compat'
import { computed, getCurrentInstance, onUnmounted, readonly, ref } from 'vue'

import { useInstalledPacks } from '@/platform/customNodes/manager/composables/nodePack/useInstalledPacks'
import { useConflictAcknowledgment } from '@/platform/customNodes/manager/composables/useConflictAcknowledgment'
import { useManagerState } from '@/platform/customNodes/manager/composables/useManagerState'
import { useComfyManagerService } from '@/platform/customNodes/manager/services/comfyManagerService'
import { useComfyManagerStore } from '@/platform/customNodes/manager/stores/comfyManagerStore'
import { useConflictDetectionStore } from '@/platform/customNodes/manager/stores/conflictDetectionStore'
import type {
  RegistryAccelerator,
  RegistryOS,
} from '@/platform/customNodes/manager/types/compatibility.types'
import type {
  ConflictDetectionResponse,
  ConflictDetectionResult,
  ImportFailureMap,
  Node,
  NodeRequirements,
  SystemEnvironment,
} from '@/platform/customNodes/manager/types/conflictDetectionTypes'
import {
  consolidateConflictsByPackage,
  deriveStatusFlags,
  evaluateCompatibility,
} from '@/platform/customNodes/manager/utils/conflictUtils'
import { normalizeOSList } from '@/platform/customNodes/manager/utils/systemCompatibility'
import { getFrontendVersion } from '@/platform/customNodes/manager/utils/versionUtil'
import { useComfyRegistryService } from '@/services/comfyRegistryService'
import { useSystemStatsStore } from '@/stores/systemStatsStore'
import type { components } from '@/types/comfyRegistryTypes'

export function useConflictDetection() {
  const managerStore = useComfyManagerStore()

  const {
    startFetchInstalled,
    installedPacks: installedRegistryPacks,
    installedPacksWithVersions,
    isReady: installedPacksReady,
  } = useInstalledPacks()

  const isDetecting = ref(false)
  const lastDetectionTime = ref<string | null>(null)
  const detectionError = ref<string | null>(null)

  const systemEnvironment = ref<SystemEnvironment | null>(null)

  const detectionResults = ref<ConflictDetectionResult[]>([])
  const storedMergedConflicts = ref<ConflictDetectionResult[]>([])

  const abortController = ref<AbortController | null>(null)

  const acknowledgment = useConflictAcknowledgment()

  const conflictStore = useConflictDetectionStore()

  const hasConflicts = computed(() => conflictStore.hasConflicts)
  const conflictedPackages = computed(() => {
    return conflictStore.conflictedPackages
  })

  const bannedPackages = computed(() => conflictStore.bannedPackages)
  const securityPendingPackages = computed(
    () => conflictStore.securityPendingPackages,
  )

  function readRunningEnvironment(): SystemEnvironment {
    const { systemStats } = useSystemStatsStore()
    return {
      comfyui_version: systemStats?.system.comfyui_version ?? '',
      frontend_version: getFrontendVersion(),
      os: systemStats?.system.os ?? '',
      accelerator: systemStats?.devices[0]?.type ?? '',
    }
  }

  async function collectSystemEnvironment(): Promise<SystemEnvironment> {
    try {
      const systemStatsStore = useSystemStatsStore()
      await until(() => systemStatsStore.isInitialized).toBe(true)

      const environment = readRunningEnvironment()
      systemEnvironment.value = environment
      return environment
    } catch {
      const fallbackEnvironment: SystemEnvironment = {
        comfyui_version: undefined,
        frontend_version: undefined,
        os: undefined,
        accelerator: undefined,
      }
      systemEnvironment.value = fallbackEnvironment
      return fallbackEnvironment
    }
  }

  async function buildNodeRequirements(): Promise<NodeRequirements[]> {
    try {
      await startFetchInstalled()

      if (
        !installedPacksReady.value ||
        installedRegistryPacks.value.length === 0
      ) {
        console.warn(
          '[ConflictDetection] No installed packages available from useInstalledPacks',
        )
        return []
      }

      const registryService = useComfyRegistryService()

      abortController.value = new AbortController()

      const versionDataMap = new Map<
        string,
        components['schemas']['NodeVersion']
      >()

      const nodeVersions = installedPacksWithVersions.value.map((pack) => ({
        node_id: pack.id,
        version: pack.version,
      }))

      if (nodeVersions.length > 0) {
        try {
          const bulkResponse = await registryService.getBulkNodeVersions(
            nodeVersions,
            abortController.value.signal,
          )

          if (bulkResponse && bulkResponse.node_versions.length > 0) {
            bulkResponse.node_versions.forEach((result) => {
              if (result.status === 'success' && result.node_version) {
                versionDataMap.set(
                  result.identifier.node_id,
                  result.node_version,
                )
              } else if (result.status === 'error') {
                console.warn(
                  `[ConflictDetection] Failed to fetch version data for ${result.identifier.node_id}@${result.identifier.version}:`,
                  result.error_message,
                )
              }
            })
          }
        } catch (error) {
          console.warn(
            '[ConflictDetection] Failed to fetch bulk version data:',
            error,
          )
        }
      }

      const requirements: NodeRequirements[] = []

      for (const installedPackVersion of installedPacksWithVersions.value) {
        const versionData = versionDataMap.get(installedPackVersion.id)
        const isEnabled = managerStore.isPackEnabled(installedPackVersion.id)

        const packInfo = find(installedRegistryPacks.value, {
          id: installedPackVersion.id,
        })

        if (versionData) {
          const { isBanned, isPending } = deriveStatusFlags(versionData.status)

          const requirement: NodeRequirements = {
            id: installedPackVersion.id,
            name: packInfo?.name || installedPackVersion.id,
            installed_version: installedPackVersion.version,
            is_enabled: isEnabled,

            supported_comfyui_version: versionData.supported_comfyui_version,
            supported_comfyui_frontend_version:
              versionData.supported_comfyui_frontend_version,
            supported_os: normalizeOSList(versionData.supported_os),
            supported_accelerators: versionData.supported_accelerators,

            version_status: versionData.status,
            is_banned: isBanned,
            is_pending: isPending,
          }

          requirements.push(requirement)
        } else {
          console.warn(
            `[ConflictDetection] No Registry data found for ${installedPackVersion.id}, using fallback`,
          )

          const fallbackRequirement: NodeRequirements = {
            id: installedPackVersion.id,
            name: packInfo?.name || installedPackVersion.id,
            installed_version: installedPackVersion.version,
            is_enabled: isEnabled,
            is_banned: false,
            is_pending: false,
          }

          requirements.push(fallbackRequirement)
        }
      }

      return requirements
    } catch (error) {
      console.warn(
        '[ConflictDetection] Failed to fetch package requirements:',
        error,
      )
      return []
    }
  }

  function analyzePackageConflicts(
    packageReq: NodeRequirements,
    systemEnvInfo: SystemEnvironment,
  ): ConflictDetectionResult {
    const conflicts = evaluateCompatibility(
      {
        supported_os: packageReq.supported_os as RegistryOS[] | undefined,
        supported_accelerators: packageReq.supported_accelerators as
          | RegistryAccelerator[]
          | undefined,
        supported_comfyui_version: packageReq.supported_comfyui_version,
        supported_comfyui_frontend_version:
          packageReq.supported_comfyui_frontend_version,
        isBanned: packageReq.is_banned,
        isPending: packageReq.is_pending,
      },
      systemEnvInfo,
    )

    const hasConflict = conflicts.length > 0

    return {
      package_id: packageReq.id ?? '',
      package_name: packageReq.name ?? '',
      has_conflict: hasConflict,
      conflicts,
      is_compatible: !hasConflict,
    }
  }

  async function fetchImportFailInfo(): Promise<ImportFailureMap> {
    try {
      const comfyManagerService = useComfyManagerService()

      if (installedPacksWithVersions.value.length === 0) {
        console.warn(
          '[ConflictDetection] No installed packages available for import failure check',
        )
        return {}
      }

      const packageIds = installedPacksWithVersions.value.map((pack) => pack.id)

      const bulkResult = await comfyManagerService.getImportFailInfoBulk(
        { cnr_ids: packageIds },
        abortController.value?.signal,
      )

      if (bulkResult) {
        const importFailures: ImportFailureMap = {}

        Object.entries(bulkResult).forEach(([packageId, failInfo]) => {
          if (failInfo !== null) {
            importFailures[packageId] = failInfo
          }
        })

        return importFailures
      }

      return {}
    } catch (error) {
      console.warn(
        '[ConflictDetection] Failed to fetch import failure information:',
        error,
      )
      return {}
    }
  }

  function detectImportFailConflicts(
    importFailInfo: ImportFailureMap,
  ): ConflictDetectionResult[] {
    const results: ConflictDetectionResult[] = []
    if (typeof importFailInfo !== 'object') {
      return results
    }

    for (const [packageId, failureInfo] of Object.entries(importFailInfo)) {
      if (!failureInfo || typeof failureInfo !== 'object') continue

      const errorMsg = failureInfo.error || 'Unknown import error'
      const fullErrorInfo = failureInfo.traceback || errorMsg

      results.push({
        package_id: packageId,
        package_name: packageId,
        has_conflict: true,
        conflicts: [
          {
            type: 'import_failed',
            current_value: errorMsg,
            required_value: fullErrorInfo,
          },
        ],
        is_compatible: false,
      })

      console.warn(
        `[ConflictDetection] Python import failure detected for ${packageId}:`,
        errorMsg,
      )
    }

    return results
  }

  async function runFullConflictAnalysis(): Promise<ConflictDetectionResponse> {
    if (isDetecting.value) {
      return {
        success: false,
        error_message: 'Already detecting conflicts',
        results: detectionResults.value,
      }
    }

    isDetecting.value = true
    detectionError.value = null

    try {
      const systemEnvInfo = await collectSystemEnvironment()

      const installedNodeRequirements = await buildNodeRequirements()

      const conflictDetectionTasks = installedNodeRequirements.map(
        async (packageReq) => {
          try {
            return analyzePackageConflicts(packageReq, systemEnvInfo)
          } catch (error) {
            console.warn(
              `[ConflictDetection] Failed to detect conflicts for package ${packageReq.name}:`,
              error,
            )
            return null
          }
        },
      )

      const conflictResults = await Promise.allSettled(conflictDetectionTasks)
      const packageResults: ConflictDetectionResult[] = conflictResults
        .map((result) => (result.status === 'fulfilled' ? result.value : null))
        .filter((result): result is ConflictDetectionResult => result !== null)

      const importFailInfo = await fetchImportFailInfo()
      const importFailResults = detectImportFailConflicts(importFailInfo)

      const allResults = [...packageResults, ...importFailResults]

      detectionResults.value = allResults
      lastDetectionTime.value = new Date().toISOString()

      if (allResults.some((result) => result.has_conflict)) {
        const conflictedResults = allResults.filter(
          (result) => result.has_conflict,
        )

        const mergedConflicts = consolidateConflictsByPackage(conflictedResults)

        conflictStore.setConflictedPackages(mergedConflicts)

        detectionResults.value = [...mergedConflicts]
        storedMergedConflicts.value = [...mergedConflicts]

        const response: ConflictDetectionResponse = {
          success: true,
          results: mergedConflicts,
          detected_system_environment: systemEnvInfo,
        }
        return response
      } else {
        conflictStore.clearConflicts()
        detectionResults.value = []
      }

      const response: ConflictDetectionResponse = {
        success: true,
        results: allResults,
        detected_system_environment: systemEnvInfo,
      }

      return response
    } catch (error) {
      console.error(
        '[ConflictDetection] Error during conflict detection:',
        error,
      )
      detectionError.value =
        error instanceof Error ? error.message : String(error)

      return {
        success: false,
        error_message: detectionError.value,
        results: [],
      }
    } finally {
      isDetecting.value = false
      if (abortController.value) {
        abortController.value = null
      }
    }
  }

  async function initializeConflictDetection(): Promise<void> {
    try {
      const systemStatsStore = useSystemStatsStore()
      await until(() => systemStatsStore.isInitialized).toBe(true)

      const managerState = useManagerState()

      if (!managerState.isNewManagerUI.value) {
        return
      }

      await runFullConflictAnalysis()
    } catch (error) {
      console.warn(
        '[ConflictDetection] Error during initialization (ignored):',
        error,
      )
    }
  }

  function cancelRequests(): void {
    if (abortController.value) {
      abortController.value.abort()
      abortController.value = null
    }
  }

  const instance = getCurrentInstance()
  if (instance) {
    onUnmounted(() => {
      cancelRequests()
    })
  }

  async function shouldShowConflictModalAfterUpdate(): Promise<boolean> {
    if (detectionResults.value.length === 0) {
      await runFullConflictAnalysis()
    }

    const hasActualConflicts = hasConflicts.value
    const canShowModal = acknowledgment.shouldShowConflictModal.value

    return hasActualConflicts && canShowModal
  }

  function checkNodeCompatibility(
    node: Node | components['schemas']['NodeVersion'],
  ) {
    const { isBanned, isPending } = deriveStatusFlags(node.status)
    const environment = systemEnvironment.value ?? readRunningEnvironment()
    const conflicts = evaluateCompatibility(
      {
        supported_os: normalizeOSList(node.supported_os),
        supported_accelerators:
          node.supported_accelerators as RegistryAccelerator[],
        supported_comfyui_version: node.supported_comfyui_version,
        supported_comfyui_frontend_version:
          node.supported_comfyui_frontend_version,
        isBanned,
        isPending,
      },
      {
        comfyui_version: environment.comfyui_version,
        frontend_version: getFrontendVersion(),
        os: environment.os,
        accelerator: environment.accelerator,
      },
    )

    return {
      hasConflict: conflicts.length > 0,
      conflicts,
    }
  }

  return {
    isDetecting: readonly(isDetecting),
    lastDetectionTime: readonly(lastDetectionTime),
    detectionError: readonly(detectionError),
    systemEnvironment: readonly(systemEnvironment),
    detectionResults: readonly(detectionResults),

    hasConflicts,
    conflictedPackages,
    bannedPackages,
    securityPendingPackages,

    runFullConflictAnalysis,
    collectSystemEnvironment,
    initializeConflictDetection,
    cancelRequests,
    shouldShowConflictModalAfterUpdate,

    checkNodeCompatibility,
  }
}
