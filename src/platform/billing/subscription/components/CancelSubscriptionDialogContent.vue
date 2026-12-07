<template>
  <CancellationStepLayout
    :title="
      didCancelSucceed
        ? $t('subscription.cancelFlow.cancelled.title')
        : $t('subscription.cancelFlow.confirm.title')
    "
    :subtitle="didCancelSucceed ? description : undefined"
    :close-disabled="isClosingBlocked"
    :on-close="onClose"
  >
    <template v-if="!didCancelSucceed">
      <p class="m-0 text-sm/5 text-muted-foreground">{{ description }}</p>
      <p class="m-0 text-sm/5">
        {{
          $t('subscription.cancelFlow.confirm.loseAccess', {
            date: formattedEndDate
          })
        }}
      </p>
      <ProjectChangeNotice :change="freshProjectChange" />
      <ul class="m-0 grid list-none grid-cols-2 gap-2 p-0">
        <li
          v-for="feature in lostFeatures"
          :key="feature.key"
          class="flex flex-col gap-1.5 rounded-[10px] border border-border/50 bg-secondary/50 p-3"
        >
          <i :class="cn(feature.icon, 'text-foreground')" aria-hidden="true" />
          <span class="text-sm">{{ feature.title }}</span>
          <span class="text-xs text-muted-foreground">
            {{ feature.description }}
          </span>
        </li>
      </ul>
    </template>

    <template #actions>
      <Button
        v-if="didCancelSucceed"
        variant="secondary"
        size="lg"
        class="w-24"
        @click="onClose"
      >
        {{ $t('subscription.cancelFlow.done') }}
      </Button>
      <template v-else>
        <Button
          variant="textonly"
          size="lg"
          :disabled="isLoading"
          @click="onClose"
        >
          {{ $t('subscription.cancelFlow.keepPlan') }}
        </Button>
        <Button
          variant="destructive"
          size="lg"
          :loading="isLoading"
          @click="onConfirmCancel"
        >
          {{ $t('subscription.cancelFlow.confirm.cancelPlan') }}
        </Button>
      </template>
    </template>
  </CancellationStepLayout>
</template>

<script setup lang="ts">
import { useToast } from '@/components/ui/toast/toastStore'
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { cn } from '@comfyorg/tailwind-utils'

import Button from '@comfyorg/design-system/button/Button'
import { useBillingContext } from '@/platform/billing/composables/useBillingContext'
import { useBillingRouting } from '@/platform/billing/composables/useBillingRouting'
import ProjectChangeNotice from '@/platform/billing/components/ProjectChangeNotice.vue'
import { useBillingPlans } from '@/platform/billing/subscription/composables/useBillingPlans'
import CancellationStepLayout from '@/platform/billing/subscription/components/CancellationStepLayout.vue'
import { useCancellationPlan } from '@/platform/billing/subscription/composables/useCancellationPlan'
import {
  createCancelFlowReporter,
  getSubscriptionCancellationMetadata
} from '@/platform/billing/subscription/utils/subscriptionCancellationTelemetry'
import { isCloud } from '@/platform/distribution/types'
import { useTelemetry } from '@comfyorg/telemetry'
import { categorizeBillingApiError } from '@/platform/billing/utils/billingFailureCategory'
import { useBillingCapabilities } from '@/platform/billing/composables/useBillingCapabilities'
import { useBillingUI } from '@/platform/billing/composables/useBillingUI'
import { useDialogStore } from '@/stores/dialogStore'
import { parseIsoDateSafe } from '@/utils/dateTimeUtil'
import { getErrorMessage } from '@comfyorg/shared-frontend-utils/errorUtil'

const {
  cancelAt,
  flowAlreadyOpened = false,
  flowAlreadyConfirmed = false,
  isScopeCurrent = () => true
} = defineProps<{
  cancelAt?: string
  flowAlreadyOpened?: boolean
  flowAlreadyConfirmed?: boolean
  isScopeCurrent?: () => boolean
}>()

const { t, n } = useI18n()
const dialogStore = useDialogStore()
const toast = useToast()
const { cancelSubscription, fetchStatus, subscription, tier } =
  useBillingContext()
const { shouldUseWorkspaceBilling } = useBillingRouting()
const { canCancel } = useBillingCapabilities()
const { permissions } = useBillingUI()
const { planName, creditGrant } = useCancellationPlan()
const telemetry = useTelemetry()
const { cancelProjectChange, fetchPlans, error: plansError } = useBillingPlans()
const plansRefreshed = ref(false)
const freshProjectChange = computed(() =>
  plansRefreshed.value ? cancelProjectChange.value : undefined
)

const isLoading = ref(false)
const didCancelSucceed = ref(false)
const didScopeAbort = ref(false)
const cancelReport = createCancelFlowReporter(
  telemetry,
  () => ({
    duration: subscription.value?.duration,
    tier: tier.value
  }),
  { confirmed: flowAlreadyConfirmed }
)

function cancellationMetadata() {
  return getSubscriptionCancellationMetadata({
    cancelAt,
    duration: subscription.value?.duration,
    endDate: subscription.value?.endDate,
    tier: tier.value
  })
}

onMounted(() => {
  void fetchPlans()
    .then(() => {
      plansRefreshed.value = !plansError.value
    })
    .catch(() => undefined)
  if (flowAlreadyOpened) return
  telemetry?.trackSubscriptionCancellation(
    'flow_opened',
    cancellationMetadata()
  )
  cancelReport.intent()
})

function reportAbandoned() {
  telemetry?.trackSubscriptionCancellation('abandoned', cancellationMetadata())
  cancelReport.abandoned()
}

onUnmounted(() => {
  if (didCancelSucceed.value || didScopeAbort.value || isLoading.value) return
  reportAbandoned()
})

const formattedEndDate = computed(() => {
  const date = parseIsoDateSafe(
    cancelAt ?? subscription.value?.endDate ?? subscription.value?.renewalDate
  )
  if (!date) return t('subscription.cancelDialog.endOfBillingPeriod')
  return date.toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric'
  })
})

const description = computed(() =>
  t('subscription.cancelFlow.confirm.description', {
    plan: planName.value,
    date: formattedEndDate.value
  })
)

function creditsTitle() {
  const grant = creditGrant.value
  if (!grant)
    return t('subscription.cancelFlow.confirm.features.credits.generic')
  const named = { credits: n(grant.credits) }
  return grant.cycle === 'yearly'
    ? t('subscription.cancelFlow.confirm.features.credits.yearly', named)
    : t('subscription.cancelFlow.confirm.features.credits.monthly', named)
}

const lostFeatures = computed(() => {
  return [
    {
      key: 'gpus',
      icon: 'icon-[lucide--cpu]',
      title: t('subscription.cancelFlow.confirm.features.gpus.title'),
      description: t(
        'subscription.cancelFlow.confirm.features.gpus.description'
      )
    },
    {
      key: 'models',
      icon: 'icon-[lucide--layers]',
      title: t('subscription.cancelFlow.confirm.features.models.title'),
      description: t(
        'subscription.cancelFlow.confirm.features.models.description'
      )
    },
    {
      key: 'customNodes',
      icon: 'icon-[lucide--blocks]',
      title: t('subscription.cancelFlow.confirm.features.customNodes.title'),
      description: t(
        'subscription.cancelFlow.confirm.features.customNodes.description'
      )
    },
    {
      key: 'credits',
      icon: 'icon-[lucide--coins]',
      title: creditsTitle(),
      description: t(
        'subscription.cancelFlow.confirm.features.credits.description'
      )
    }
  ]
})

const isClosingBlocked = computed(
  () => isLoading.value && !didCancelSucceed.value
)

function onClose() {
  if (isClosingBlocked.value) return
  dialogStore.closeDialog({ key: 'cancel-subscription' })
}

function abortForScopeChange() {
  didScopeAbort.value = true
  toast.warning(t('subscription.cancelDialog.workspaceChanged'))
  dialogStore.closeDialog({ key: 'cancel-subscription' })
}

function lacksWorkspaceCancelPermission() {
  return (
    shouldUseWorkspaceBilling.value &&
    !(isCloud
      ? canCancel.value
      : permissions.value.canManageSubscriptionLifecycle)
  )
}

function reportCancelFailure(error: unknown, confirmedBeforeCall: boolean) {
  if (!confirmedBeforeCall) {
    telemetry?.trackSubscriptionCancellation('failed', cancellationMetadata())
    cancelReport.confirmed({ operationFollows: false })
    cancelReport.failed(categorizeBillingApiError(error))
  }
  toast.error(t('subscription.cancelDialog.failed'), {
    description: getErrorMessage(error) ?? t('g.unknownError')
  })
  isLoading.value = false
}

function reportWorkspaceConfirmed() {
  telemetry?.trackSubscriptionCancellation('confirmed', cancellationMetadata())
  cancelReport.confirmed({ operationFollows: true })
}

async function finishWorkspaceCancel() {
  didCancelSucceed.value = true
  try {
    await fetchStatus()
  } catch {
    // Cancellation already succeeded; stale local subscription status should not report failure.
  }
  isLoading.value = false
}

function handleCancelError(error: unknown, confirmedBeforeCall: boolean) {
  if (!isScopeCurrent()) return abortForScopeChange()
  reportCancelFailure(error, confirmedBeforeCall)
}

async function finishCancel(confirmedBeforeCall: boolean) {
  if (!isScopeCurrent()) return abortForScopeChange()
  if (!confirmedBeforeCall) reportWorkspaceConfirmed()
  await finishWorkspaceCancel()
}

async function onConfirmCancel() {
  if (!isScopeCurrent()) return abortForScopeChange()
  if (lacksWorkspaceCancelPermission()) return

  const confirmedBeforeCall = shouldUseWorkspaceBilling.value
  if (confirmedBeforeCall) reportWorkspaceConfirmed()
  isLoading.value = true
  try {
    await cancelSubscription(isScopeCurrent)
  } catch (error) {
    return handleCancelError(error, confirmedBeforeCall)
  }
  await finishCancel(confirmedBeforeCall)
}
</script>
