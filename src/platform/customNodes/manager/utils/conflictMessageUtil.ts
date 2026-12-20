import type { ConflictDetail } from '@/platform/customNodes/manager/types/conflictDetectionTypes'

export function getConflictMessage(
  conflict: ConflictDetail,
  t: (key: string, params?: Record<string, unknown>) => string,
): string {
  const messageKey = `manager.conflicts.conflictMessages.${conflict.type}`

  if (
    conflict.type === 'comfyui_version' ||
    conflict.type === 'frontend_version' ||
    conflict.type === 'os' ||
    conflict.type === 'accelerator'
  ) {
    return t(messageKey, {
      current: conflict.current_value,
      required: conflict.required_value,
    })
  }

  if (conflict.type === 'banned' || conflict.type === 'pending') {
    return t(messageKey)
  }

  return t('manager.conflicts.conflictMessages.generic', {
    current: conflict.current_value,
    required: conflict.required_value,
  })
}

export function getJoinedConflictMessages(
  conflicts: ConflictDetail[],
  t: (key: string, params?: Record<string, unknown>) => string,
  separator = '; ',
): string {
  return conflicts
    .map((conflict) => getConflictMessage(conflict, t))
    .join(separator)
}
