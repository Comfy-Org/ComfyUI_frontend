import type { ReportErrorOptions } from '@comfyorg/telemetry/reportError'

import {
  isLoopbackOnlyRefusal,
  SkillPacksApiError
} from '@/platform/skills/api/skillsApi'

export function skillPacksReporting(
  error: unknown
): Pick<ReportErrorOptions, 'sentryMode'> {
  const expected =
    (error instanceof SkillPacksApiError && error.status === 401) ||
    isLoopbackOnlyRefusal(error)
  return expected ? { sentryMode: 'never' } : {}
}
