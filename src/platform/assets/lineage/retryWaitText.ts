import { t } from '@/i18n'

/** "Try again in N seconds." up to a minute, then whole minutes rounded up. */
export function retryWaitText(seconds: number): string {
  if (seconds <= 60) return t('assetLineage.tryAgainIn', { seconds }, seconds)
  const minutes = Math.ceil(seconds / 60)
  return t('assetLineage.tryAgainInMinutes', { minutes }, minutes)
}
