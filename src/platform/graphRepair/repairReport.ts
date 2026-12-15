import { useToast } from '@/components/ui/toast/toastStore'
import { t } from '@/i18n'
import { createToastId } from '@/types/toastId'

const reportToasts = {
  primitiveConversion: createToastId(),
  rerouteConversion: createToastId(),
  textFormatFold: createToastId(),
  mathExpressionFold: createToastId(),
  load3dSplit: createToastId(),
  load3dMeshSplit: createToastId(),
}

interface RepairReport {
  namespace: keyof typeof reportToasts
  changed: number
  unchanged: readonly string[]
}

function unchangedSummary({
  namespace,
  unchanged,
}: RepairReport): string | undefined {
  if (!unchanged.length) return undefined
  const counts = new Map<string, number>()
  for (const reason of unchanged)
    counts.set(reason, (counts.get(reason) ?? 0) + 1)
  const reasons = [...counts]
    .map(
      ([reason, count]) => `${t(`${namespace}.reasons.${reason}`)} (${count})`,
    )
    .join(', ')
  return t(
    `${namespace}.leftUnchanged`,
    { count: unchanged.length, reasons },
    unchanged.length,
  )
}

/** Replaces the repair's previous toast with how many nodes it changed and why it left the others unchanged. */
export function reportRepair(report: RepairReport) {
  const toast = useToast()
  const id = reportToasts[report.namespace]
  const description = unchangedSummary(report)
  const options = { id, description, duration: description ? 5000 : 3000 }
  if (report.changed)
    toast.success(
      t(
        `${report.namespace}.converted`,
        { count: report.changed },
        report.changed,
      ),
      options,
    )
  else if (description) toast.warning(t(`${report.namespace}.title`), options)
  else toast.dismiss(id)
}
