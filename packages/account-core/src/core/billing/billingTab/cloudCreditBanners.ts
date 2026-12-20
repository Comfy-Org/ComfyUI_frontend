import type { PlanRowFacts } from './planRow'

export function cloudCreditBannersAllowed(
  subscriptionState: PlanRowFacts['subscriptionState'],
  isActive: boolean,
): boolean {
  if (subscriptionState === null) return isActive
  return (
    subscriptionState === 'active' || subscriptionState === 'cancel_scheduled'
  )
}
