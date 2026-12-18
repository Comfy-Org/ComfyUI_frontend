import { useTelemetry } from '@comfyorg/telemetry'
import { computed, onMounted, onScopeDispose, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useToast } from '@/components/ui/toast/toastStore'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { useBillingCapabilities } from '@/platform/billing/composables/useBillingCapabilities'
import type { TaxExemptionUploadFailure } from '@comfyorg/telemetry/types'
import type {
  TaxExemption,
  TaxExemptionPort
} from '@/platform/billing/taxExemption/taxExemptionPort'
import { pendingServerFact } from '@/platform/serverFacts/pendingServerFact'
import type { ServerFact } from '@/platform/serverFacts/serverFact'
import { useWorkspaceIdentity } from '@/platform/workspace/ports/workspaceIdentity'

/** The active workspace's tax exemption certificate: served review state, upload permission and upload. */
export function useTaxExemption(port: TaxExemptionPort) {
  const { t } = useI18n()
  const toast = useToast()
  const { flags } = useFeatureFlags()
  const workspace = useWorkspaceIdentity()
  const capabilities = useBillingCapabilities()

  const exemption = shallowRef<TaxExemption | null>(null)
  let readGeneration = 0
  let lastViewed = ''

  function show(next: TaxExemption | null) {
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

  const canUpload = computed<ServerFact<'can_upload_tax_exemption'>>(() =>
    pendingServerFact('BE-29599', capabilities.canManageBilling.value)
  )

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
  ): Promise<'submitted' | TaxExemptionUploadFailure> {
    const workspaceId = exemption.value?.workspace_id
    if (!workspaceId) return 'unexpected_response'
    const result = await port.upload(workspaceId, file)
    if (result.kind === 'failed') {
      useTelemetry()?.trackTaxExemptionUploadFailed({
        workspace_id: workspaceId,
        reason: result.reason
      })
      return result.reason
    }
    useTelemetry()?.trackTaxExemptionSubmitted({ workspace_id: workspaceId })
    toast.success(t('workspacePanel.billingTab.taxExemption.received'))
    if (workspace.activeWorkspaceId === workspaceId) {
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

  return { exemption, canUpload, openUpload, upload }
}
