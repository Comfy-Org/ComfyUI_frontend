import type { InjectionKey } from 'vue'

import type { BlankCanvasTarget } from './useBlankCanvasSearch'

/**
 * Moves the results menu's one highlight to the row under the pointer, so
 * hover and the keyboard selection are the same state and Enter acts on it.
 */
export const HIGHLIGHT_TARGET: InjectionKey<
  (target: BlankCanvasTarget) => void
> = Symbol('highlightTarget')
