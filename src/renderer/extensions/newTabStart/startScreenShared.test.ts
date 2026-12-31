import { describe, expect, it } from 'vitest'

import {
  isPlainEscape,
  startScreenBox,
  startScreenEscape,
} from './startScreenShared'

describe('startScreenEscape', () => {
  const base = {
    handled: false,
    fromStartScreen: true,
    menuOpen: false,
    modalOpen: false,
  }

  it.for([
    { case: 'nothing open', change: {}, expected: 'dismiss' },
    { case: 'menu open', change: { menuOpen: true }, expected: 'closeMenu' },
    { case: 'already handled', change: { handled: true }, expected: 'ignore' },
    {
      case: 'outside start screen',
      change: { fromStartScreen: false },
      expected: 'ignore',
    },
    { case: 'modal open', change: { modalOpen: true }, expected: 'ignore' },
  ])('returns $expected when $case', ({ change, expected }) => {
    expect(startScreenEscape({ ...base, ...change })).toBe(expected)
  })
})

describe('isPlainEscape', () => {
  it('accepts a bare Escape and rejects other keys', () => {
    expect(isPlainEscape(new KeyboardEvent('keydown', { key: 'Escape' }))).toBe(
      true,
    )
    expect(isPlainEscape(new KeyboardEvent('keydown', { key: 'Enter' }))).toBe(
      false,
    )
  })

  it.for([
    { name: 'IME composing', init: { isComposing: true } },
    { name: 'IME keyCode 229', init: { keyCode: 229 } },
    { name: 'Shift', init: { shiftKey: true } },
    { name: 'Ctrl', init: { ctrlKey: true } },
    { name: 'Meta', init: { metaKey: true } },
    { name: 'Alt', init: { altKey: true } },
  ])('ignores Escape with $name', ({ init }) => {
    expect(
      isPlainEscape(new KeyboardEvent('keydown', { key: 'Escape', ...init })),
    ).toBe(false)
  })
})

describe('startScreenBox', () => {
  const canvas = { left: 300, top: 40, right: 1000, bottom: 800 }

  it('covers only the canvas when no side panel is showing, and unions it when present', () => {
    expect(startScreenBox(canvas, null)).toEqual(canvas)
    expect(
      startScreenBox(canvas, { left: 1000, top: 40, right: 1300, bottom: 800 }),
    ).toEqual({ left: 300, top: 40, right: 1300, bottom: 800 })
  })
})
