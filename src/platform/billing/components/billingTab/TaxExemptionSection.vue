<template>
  <section
    v-if="exemption"
    class="flex flex-col gap-3"
    data-testid="billing-tax-exemption-section"
  >
    <h2 class="m-0 text-base font-medium text-foreground">
      {{ $t(`${k}.title`) }}
    </h2>
    <div
      class="flex flex-col gap-3 rounded-xl border border-border px-5 py-4 sm:flex-row sm:items-center sm:justify-between"
    >
      <p
        v-if="exemption.status === 'none'"
        class="m-0 text-sm text-muted-foreground"
      >
        {{
          $t(
            exemption.can_upload
              ? 'workspacePanel.billingTab.taxExemption.empty'
              : 'workspacePanel.billingTab.taxExemption.emptyReadOnly',
          )
        }}
      </p>
      <div v-else class="flex min-w-0 gap-3">
        <i
          class="mt-0.5 icon-[lucide--file] text-muted-foreground"
          aria-hidden="true"
        />
        <div class="flex min-w-0 flex-col gap-1">
          <div class="flex min-w-0 flex-wrap items-center gap-2">
            <span class="truncate text-sm text-foreground">
              {{ exemption.file_name }}
            </span>
            <Badge variant="status" :severity="SEVERITY[exemption.status]">
              {{ $t(STATUS_LABEL[exemption.status]) }}
            </Badge>
          </div>
          <p class="m-0 text-sm text-muted-foreground">{{ detail }}</p>
        </div>
      </div>
      <Button
        v-if="exemption.can_upload"
        variant="secondary"
        size="md"
        class="shrink-0"
        @click="startUpload"
      >
        <i class="icon-[lucide--upload]" aria-hidden="true" />
        {{ uploadLabel }}
      </Button>
      <Button
        v-else-if="exemption.status === 'declined'"
        variant="secondary"
        size="md"
        class="shrink-0"
        :loading="isLoadingSupport"
        @click="handleMessageSupport"
      >
        {{ $t(`${k}.contactSupport`) }}
      </Button>
    </div>
    <TaxExemptionUploadDialog
      v-model:open="uploading"
      :workspace-name="workspace.activeWorkspace?.name ?? null"
      :legal-name="exemption.legal_name ?? null"
      :upload
    />
  </section>
</template>

<script setup lang="ts">
import Badge from '@comfyorg/design-system/badge/Badge'
import Button from '@comfyorg/design-system/button/Button'
import type { BadgeVariants } from '@comfyorg/design-system/lib/badge/badge.variants'
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import TaxExemptionUploadDialog from '@/platform/billing/components/billingTab/TaxExemptionUploadDialog.vue'
import { useTaxExemption } from '@/platform/billing/composables/useTaxExemption'
import { useMessageSupport } from '@/platform/billing/subscription/composables/useSubscriptionActions'
import { httpTaxExemptionPort } from '@/platform/billing/taxExemption/taxExemptionPort'
import type {
  TaxExemptionPort,
  TaxExemptionStatus,
} from '@/platform/billing/taxExemption/taxExemptionPort'
import { useWorkspaceIdentity } from '@/platform/workspace/ports/workspaceIdentity'

const k = 'workspacePanel.billingTab.taxExemption'

const SEVERITY: Record<
  Exclude<TaxExemptionStatus, 'not_eligible'>,
  BadgeVariants['severity']
> = {
  none: 'muted',
  under_review: 'muted',
  needs_changes: 'warning',
  declined: 'danger',
  approved: 'success',
  expired: 'muted',
}

const { port = httpTaxExemptionPort } = defineProps<{
  port?: TaxExemptionPort
}>()

const { t, d } = useI18n()
const workspace = useWorkspaceIdentity()
const { exemption, openUpload, upload } = useTaxExemption(port)
const { isLoadingSupport, handleMessageSupport } = useMessageSupport()
const uploading = ref(false)

function calendarDate(isoDate: string): string {
  return d(new Date(isoDate), { dateStyle: 'medium', timeZone: 'UTC' })
}

const detail = computed(() => {
  const current = exemption.value
  switch (current?.status) {
    case 'under_review':
      return t(`${k}.underReview`, {
        date: d(new Date(current.submitted_at), { dateStyle: 'medium' }),
      })
    case 'needs_changes':
      return t(
        current.can_upload
          ? 'workspacePanel.billingTab.taxExemption.needsChangesResubmit'
          : 'workspacePanel.billingTab.taxExemption.needsChanges',
        { reason: current.reason },
      )
    case 'declined':
      return t(`${k}.declined`)
    case 'approved':
      return t(`${k}.approved`, {
        from: calendarDate(current.effective_from),
        to: calendarDate(current.effective_to),
      })
    case 'expired':
      return t(
        current.can_upload
          ? 'workspacePanel.billingTab.taxExemption.expiredRenew'
          : 'workspacePanel.billingTab.taxExemption.expired',
        { date: calendarDate(current.effective_to) },
      )
    default:
      return ''
  }
})

const STATUS_LABEL: Record<
  Exclude<TaxExemptionStatus, 'none' | 'not_eligible'>,
  string
> = {
  under_review: 'workspacePanel.billingTab.taxExemption.status.under_review',
  needs_changes: 'workspacePanel.billingTab.taxExemption.status.needs_changes',
  declined: 'workspacePanel.billingTab.taxExemption.status.declined',
  approved: 'workspacePanel.billingTab.taxExemption.status.approved',
  expired: 'workspacePanel.billingTab.taxExemption.status.expired',
}

const UPLOAD_LABEL: Partial<Record<TaxExemptionStatus, string>> = {
  none: 'workspacePanel.billingTab.taxExemption.uploadCertificate',
  needs_changes: 'workspacePanel.billingTab.taxExemption.uploadNewVersion',
  expired: 'workspacePanel.billingTab.taxExemption.uploadNewCertificate',
}

const uploadLabel = computed(() =>
  t(
    (exemption.value && UPLOAD_LABEL[exemption.value.status]) ??
      'workspacePanel.billingTab.taxExemption.uploadCertificate',
  ),
)

function startUpload() {
  openUpload()
  uploading.value = true
}
</script>
