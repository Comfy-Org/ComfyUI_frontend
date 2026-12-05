import { useToast } from '@/components/ui/toast/toastStore'
import { t } from '@/i18n'

interface RepairReport {
  namespace:
    | 'primitiveConversion'
    | 'rerouteConversion'
    | 'textFormatFold'
    | 'mathExpressionFold'
  changed: number
  unchanged: readonly string[]
}

function unchangedSummary({
  namespace,
  unchanged
}: RepairReport): string | undefined {
  if (!unchanged.length) return undefined
  const counts = new Map<string, number>()
  for (const reason of unchanged)
    counts.set(reason, (counts.get(reason) ?? 0) + 1)
  const reasons = [...counts]
    .map(
      ([reason, count]) => `${t(`${namespace}.reasons.${reason}`)} (${count})`
    )
    .join(', ')
  return t(
    `${namespace}.leftUnchanged`,
    { count: unchanged.length, reasons },
    unchanged.length
  )
}

/** Toasts how many nodes a repair changed and why it left the others unchanged. */
export function reportRepair(report: RepairReport) {
  const toast = useToast()
  const description = unchangedSummary(report)
  if (!report.changed) {
    if (description)
      toast.warning(t(`${report.namespace}.title`), { description })
    return
  }
  toast.success(
    t(
      `${report.namespace}.converted`,
      { count: report.changed },
      report.changed
    ),
    { description, duration: description ? undefined : 3000 }
  )
}
