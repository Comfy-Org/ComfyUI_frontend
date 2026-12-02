import { invalidArgument } from '@/platform/nodeApi/shared/invalidArgument'
import type { NodeStatusLevel } from '@/platform/nodeApi/v4/types'
import { checkedChoice, checkedString } from './checkedArguments'

const LEVELS = {
  info: true,
  warning: true,
  error: true
} satisfies Record<NodeStatusLevel, true>

/** A status `setStatus` shows, or `null` to clear the pack's. */
export function checkedStatus(
  level: unknown,
  text: unknown
): { readonly level: NodeStatusLevel; readonly text: string } | null {
  const checkedLevel = checkedChoice('setStatus', 'level', level, LEVELS)
  if (text === null) return null
  return { level: checkedLevel, text: checkedString('setStatus', 'text', text) }
}

/** A fraction from 0 to 1 `setProgress` shows, or `null` to clear the pack's. */
export function checkedProgress(fraction: unknown): number | null {
  if (fraction === null) return null
  if (typeof fraction !== 'number' || !(fraction >= 0 && fraction <= 1)) {
    throw invalidArgument(
      'setProgress',
      'a fraction from 0 to 1, or null',
      fraction
    )
  }
  return fraction
}
