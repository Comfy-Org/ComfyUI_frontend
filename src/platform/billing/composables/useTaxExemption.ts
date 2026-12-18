import { useTelemetry } from '@comfyorg/telemetry'
import { onMounted, onScopeDispose, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useToast } from '@/components/ui/toast/toastStore'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import type { TaxExemptionUploadFailure } from '@comfyorg/telemetry/types'
import type {
  TaxExemption,
  TaxExemptionPort
} from '@/platform/billing/taxExemption/taxExemptionPort'
import { useWorkspaceIdentity } from '@/platform/workspace/ports/workspaceIdentity'

type ShownTaxExemption = Exclude<TaxExemption, { status: 'not_eligible' }>

const REFRESH_ON: ReadonlySet<TaxExemptionUploadFailure> = new Set([
  'forbidden',
  'already_under_review'
])

/** The active workspace's tax exemption certificate as served, hidden when not eligible, and its upload. */
export function useTaxExemption(port: TaxExemptionPort) {
  const { t } = useI18n()
  const toast = useToast()
  const { flags } = useFeatureFlags()
  const workspace = useWorkspaceIdentity()

  const exemption = shallowRef<ShownTaxExemption | null>(null)
  let readGeneration = 0
  let lastViewed = ''

  function show(read: TaxExemption | null) {
    const next = read?.status === 'not_eligible' ? null : read
    exemption.value = next
    if (!next) return
    const viewed = `${next.workspace_id}:${next.status}`
    if (viewed === lastViewed) return
    lastViewed = viewed
    useTelemetry()?.trackTaxExemptionViewed({
      workspace_id: next.workspace_id,
      status: next.status
    })
  }

  async function refresh() {
    const generation = ++readGeneration
    const workspaceId = workspace.activeWorkspaceId
    if (!flags.taxExemptionUploadEnabled || !workspaceId) {
      exemption.value = null
      return
    }
    const next = await port.read(workspaceId)
    if (generation === readGeneration) show(next)
  }

  function openUpload() {
    const current = exemption.value
    if (!current) return
    useTelemetry()?.trackTaxExemptionUploadOpened({
      workspace_id: current.workspace_id,
      status: current.status
    })
  }

  async function upload(
    file: File
  ): Promise<'submitted' | 'refreshed' | TaxExemptionUploadFailure> {
    const workspaceId = exemption.value?.workspace_id
    if (!workspaceId) return 'unexpected_response'
    const result = await port.upload(workspaceId, file)
    if (result.kind === 'failed') {
      useTelemetry()?.trackTaxExemptionUploadFailed({
        workspace_id: workspaceId,
        reason: result.reason
      })
      if (!REFRESH_ON.has(result.reason)) return result.reason
      toast.error(t('g.error'), {
        description: t('workspacePanel.billingTab.taxExemption.refused')
      })
      await refresh()
      return 'refreshed'
    }
    useTelemetry()?.trackTaxExemptionSubmitted({ workspace_id: workspaceId })
    toast.success(t('workspacePanel.billingTab.taxExemption.received'))
    if (
      flags.taxExemptionUploadEnabled &&
      workspace.activeWorkspaceId === workspaceId
    ) {
      readGeneration++
      show(result.exemption)
    }
    return 'submitted'
  }

  watch(
    () => [workspace.activeWorkspaceId, flags.taxExemptionUploadEnabled],
    () => void refresh()
  )
  onMounted(() => void refresh())
  onScopeDispose(() => readGeneration++)

  return { exemption, openUpload, upload }
}
