import { useTelemetry } from '@comfyorg/telemetry'
import type { TaxExemptionUploadFailure } from '@comfyorg/telemetry/types'
import { onMounted, onScopeDispose, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useToast } from '@/components/ui/toast/toastStore'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import type {
  TaxExemption,
  TaxExemptionPort,
} from '@/platform/billing/taxExemption/taxExemptionPort'
import { useWorkspaceIdentity } from '@/platform/workspace/ports/workspaceIdentity'

type ShownTaxExemption = Exclude<TaxExemption, { status: 'not_eligible' }>

const REFUSAL_MESSAGE: Partial<Record<TaxExemptionUploadFailure, string>> = {
  forbidden: 'workspacePanel.billingTab.taxExemption.refusedForbidden',
  already_under_review:
    'workspacePanel.billingTab.taxExemption.refusedAlreadyUnderReview',
}

const LOST_RESPONSE: ReadonlySet<TaxExemptionUploadFailure> = new Set([
  'server_error',
  'unexpected_response',
])

/** The active workspace's tax exemption certificate as served, hidden when not eligible, and its upload. */
export function useTaxExemption(port: TaxExemptionPort) {
  const { t } = useI18n()
  const toast = useToast()
  const { flags } = useFeatureFlags()
  const workspace = useWorkspaceIdentity()

  const exemption = shallowRef<ShownTaxExemption | null>(null)
  const isUploadOpen = shallowRef(false)
  let readGeneration = 0
  let uploadAttempt = 0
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
      status: next.status,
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
    if (!current?.can_upload) return
    isUploadOpen.value = true
    useTelemetry()?.trackTaxExemptionUploadOpened({
      workspace_id: current.workspace_id,
      status: current.status,
    })
  }

  function isCurrent(workspaceId: string, attempt: number) {
    return (
      attempt === uploadAttempt &&
      flags.taxExemptionUploadEnabled &&
      workspace.activeWorkspaceId === workspaceId
    )
  }

  function confirmReceived(received: TaxExemption) {
    toast.success(t('workspacePanel.billingTab.taxExemption.received'))
    readGeneration++
    show(received)
  }

  async function reconcileLostResponse(
    workspaceId: string,
    attempt: number,
    reason: TaxExemptionUploadFailure,
  ): Promise<'submitted' | 'refreshed' | TaxExemptionUploadFailure> {
    const generation = ++readGeneration
    const read = await port.read(workspaceId)
    if (generation !== readGeneration || !isCurrent(workspaceId, attempt))
      return 'refreshed'
    if (!read) return reason
    if (read.status !== 'under_review') {
      if (read.can_upload) return reason
      isUploadOpen.value = false
      show(read)
      return 'refreshed'
    }
    toast.info(
      t('workspacePanel.billingTab.taxExemption.refusedAlreadyUnderReview'),
    )
    show(read)
    return 'submitted'
  }

  async function upload(
    file: File,
  ): Promise<'submitted' | 'refreshed' | TaxExemptionUploadFailure> {
    const workspaceId = exemption.value?.workspace_id
    if (!workspaceId) return 'unexpected_response'
    const attempt = ++uploadAttempt
    const result = await port.upload(workspaceId, file)
    if (result.kind === 'failed') {
      const reportFailed = () =>
        useTelemetry()?.trackTaxExemptionUploadFailed({
          workspace_id: workspaceId,
          reason: result.reason,
        })
      if (!isCurrent(workspaceId, attempt)) {
        reportFailed()
        return 'refreshed'
      }
      if (LOST_RESPONSE.has(result.reason)) {
        const outcome = await reconcileLostResponse(
          workspaceId,
          attempt,
          result.reason,
        )
        if (outcome === 'submitted')
          useTelemetry()?.trackTaxExemptionSubmitted({
            workspace_id: workspaceId,
          })
        else reportFailed()
        return outcome
      }
      reportFailed()
      const refusal = REFUSAL_MESSAGE[result.reason]
      if (!refusal) return result.reason
      toast.error(t('g.error'), { description: t(refusal) })
      await refresh()
      return 'refreshed'
    }
    useTelemetry()?.trackTaxExemptionSubmitted({ workspace_id: workspaceId })
    if (isCurrent(workspaceId, attempt)) confirmReceived(result.exemption)
    return 'submitted'
  }

  watch(
    [() => workspace.activeWorkspaceId, () => flags.taxExemptionUploadEnabled],
    () => {
      uploadAttempt++
      isUploadOpen.value = false
      exemption.value = null
      void refresh()
    },
  )
  onMounted(() => void refresh())
  onScopeDispose(() => {
    readGeneration++
    uploadAttempt++
  })

  return { exemption, isUploadOpen, openUpload, upload }
}
