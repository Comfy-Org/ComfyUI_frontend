import type { ErrorGroupSeverity } from '@/platform/workflowErrors/panel/types'
import type { NodeErrorSeverity } from '@/renderer/extensions/vueNodes/utils/nodeErrorState'

const ERROR_SEVERITY_TONE = {
  error: 'destructive',
  missing: 'warning',
  warning: 'warning',
  notice: 'secondary',
  none: undefined,
} satisfies Record<
  NodeErrorSeverity | ErrorGroupSeverity | 'notice',
  'destructive' | 'warning' | 'secondary' | undefined
>

export function getErrorSeverityTone<
  T extends NodeErrorSeverity | ErrorGroupSeverity | 'notice',
>(severity: T) {
  return ERROR_SEVERITY_TONE[severity]
}
