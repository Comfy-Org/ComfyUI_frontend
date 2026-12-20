import { getSlotColor } from '@/constants/slotColors'
import { t } from '@/i18n'

import type { PromptToken, PromptTokenKind } from './promptReferenceFormats'

export const promptTextareaClass =
  'resize-y rounded-md border-(length:--node-widget-border-width) border-solid border-node-border bg-input font-mono text-(length:--comfy-textarea-font-size) leading-normal focus-visible:ring'

export function promptHistoryAction(
  event: KeyboardEvent,
  { readOnly }: { readOnly: boolean },
) {
  if (
    readOnly ||
    event.isComposing ||
    !(event.ctrlKey || event.metaKey) ||
    event.key.toLowerCase() !== 'z'
  )
    return
  event.preventDefault()
  event.stopPropagation()
  return event.shiftKey ? 'redo' : 'undo'
}

const promptTokenColors: Record<PromptTokenKind, string> = {
  variable: getSlotColor('STRING', 'var(--color-gold-500)'),
  image: getSlotColor('IMAGE', 'var(--color-azure-400)'),
  video: getSlotColor('VIDEO', 'var(--color-plum-400)'),
  audio: getSlotColor('AUDIO', 'var(--color-jade-400)'),
  subject: 'var(--color-magenta-300)',
  object: getSlotColor('MASK', 'var(--color-ocean-300)'),
  control: 'var(--muted-foreground)',
  section: 'var(--foreground)',
}

export const savedVariableColor =
  'color-mix(in srgb, var(--color-plum-300) 60%, var(--foreground))'

/** The highlight color of a token; saved library copies stand apart from other local text. */
export function promptTokenColor(
  token: Pick<PromptToken, 'kind' | 'variableId'>,
  savedIds: ReadonlySet<string>,
) {
  return token.variableId && savedIds.has(token.variableId)
    ? savedVariableColor
    : `color-mix(in srgb, ${promptTokenColors[token.kind]} 60%, var(--foreground))`
}

export function promptTokenIssueColor(token: PromptToken) {
  if (!token.issue) return undefined
  return token.issue === 'openTag' ? 'var(--warning)' : 'var(--destructive)'
}

export function promptTokenNote(token: PromptToken, format?: string) {
  if (token.issue === 'missingVariable')
    return t('promptComposition.missingVariable')
  if (token.issue === 'unclosed') return t('promptComposition.unclosedTag')
  if (token.issue === 'openTag')
    return t('promptComposition.openTag', { name: token.text.slice(1, -1) })
  if (token.issue === 'outOfRange')
    return token.max === undefined
      ? t('promptComposition.countsFromOne', {
          format,
          noun: t(`promptComposition.referenceNoun.${token.kind}`, 2),
        })
      : t('promptComposition.outOfRange', {
          format,
          count: token.max,
          noun: t(`promptComposition.referenceNoun.${token.kind}`, token.max),
        })
  if (token.kind === 'variable') return undefined
  return t(`promptComposition.tokenKind.${token.kind}`)
}
