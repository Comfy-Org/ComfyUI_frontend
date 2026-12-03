import { describe, expect, it } from 'vitest'

import { startScreenEscape } from './startScreenEscape'

const base = { handled: false, fromStartScreen: true, menuOpen: false }

describe('startScreenEscape', () => {
  it('dismisses the start screen when nothing is open', () => {
    expect(startScreenEscape(base)).toBe('dismiss')
  })

  it('closes an open results menu first', () => {
    expect(startScreenEscape({ ...base, menuOpen: true })).toBe('closeMenu')
  })

  it('leaves Esc to a field that already used it', () => {
    expect(startScreenEscape({ ...base, handled: true })).toBe('ignore')
  })

  it('ignores Esc from a dialog or side panel', () => {
    expect(startScreenEscape({ ...base, fromStartScreen: false })).toBe(
      'ignore'
    )
  })
})
