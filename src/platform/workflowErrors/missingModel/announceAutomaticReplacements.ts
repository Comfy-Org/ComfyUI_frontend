import { useToast } from '@/components/ui/toast/toastStore'
import { t } from '@/i18n'
import type { MissingModelCandidate } from '@/platform/workflowErrors/missingModel/types'

export function announceAutomaticReplacements(
  candidates: readonly MissingModelCandidate[],
): void {
  const changes = [
    ...new Set(
      candidates
        .filter((c) => c.replacedAutomatically)
        .map((c) => `${c.rewrittenFrom} → ${c.name}`),
    ),
  ]
  if (!changes.length) return
  useToast().info(t('toastMessages.missingModelsReplaced', changes.length), {
    description: changes.join('\n'),
  })
}
