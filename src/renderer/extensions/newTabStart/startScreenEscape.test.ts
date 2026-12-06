import { describe, expect, it } from 'vitest'

import { isPlainEscape, startScreenEscape } from './startScreenEscape'

const base = {
  handled: false,
  fromStartScreen: true,
  menuOpen: false,
  modalOpen: false
}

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

  it('leaves Esc to a dialog open over the screen, even with focus on the page', () => {
    expect(startScreenEscape({ ...base, modalOpen: true })).toBe('ignore')
  })
})

describe('isPlainEscape', () => {
  it('accepts a bare Escape', () => {
    expect(isPlainEscape(new KeyboardEvent('keydown', { key: 'Escape' }))).toBe(
      true
    )
  })

  it.for([
    { name: 'an IME candidate being cancelled', init: { isComposing: true } },
    { name: 'IME keyCode 229', init: { keyCode: 229 } },
    { name: 'Shift', init: { shiftKey: true } },
    { name: 'Ctrl', init: { ctrlKey: true } },
    { name: 'Meta', init: { metaKey: true } },
    { name: 'Alt', init: { altKey: true } }
  ])('ignores Escape with $name', ({ init }) => {
    expect(
      isPlainEscape(new KeyboardEvent('keydown', { key: 'Escape', ...init }))
    ).toBe(false)
  })

  it('ignores other keys', () => {
    expect(isPlainEscape(new KeyboardEvent('keydown', { key: 'Enter' }))).toBe(
      false
    )
  })
})
