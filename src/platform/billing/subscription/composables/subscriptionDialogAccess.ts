import type { SubscriptionDialogOptions } from '@/platform/billing/composables/types'

interface SubscriptionDialogAccess {
  show(options?: SubscriptionDialogOptions): Promise<boolean>
}

export let useSubscriptionDialogAccess: () => SubscriptionDialogAccess

export function provideSubscriptionDialog(
  useDialog: () => SubscriptionDialogAccess,
): void {
  useSubscriptionDialogAccess = useDialog
}
