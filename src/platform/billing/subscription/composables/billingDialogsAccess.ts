import type {
  SubscriptionDialogOptions,
  TopUpCreditsDialogOptions,
} from '@/platform/billing/composables/types'
import type { ExtensionDialogService } from '@/services/dialogServiceTypes'

type BillingDialogsAccess = Pick<
  ExtensionDialogService,
  'showDowngradeToPersonalDialog'
> & {
  showSubscriptionRequiredDialog(
    options?: SubscriptionDialogOptions,
  ): Promise<boolean>
  showTopUpCreditsDialog(options?: TopUpCreditsDialogOptions): Promise<unknown>
}

export let useBillingDialogsAccess: () => BillingDialogsAccess

export function provideBillingDialogs(
  useDialogs: () => BillingDialogsAccess,
): void {
  useBillingDialogsAccess = useDialogs
}
