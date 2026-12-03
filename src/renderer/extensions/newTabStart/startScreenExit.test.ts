import { describe, expect, it } from 'vitest'

import { startScreenExitClasses } from './startScreenExit'

describe('startScreenExitClasses', () => {
  it('fades, lifts and shrinks slightly over 200ms when animated', () => {
    const classes = startScreenExitClasses('animated')

    expect(classes.leaveActiveClass).toContain('duration-200')
    expect(classes.leaveActiveClass).toContain('ease-out')
    expect(classes.leaveToClass).toContain('opacity-0')
    expect(classes.leaveToClass).toContain('-translate-y-2')
  })

  it('leaves at once under reduced motion', () => {
    const { leaveActiveClass } = startScreenExitClasses('animated')

    expect(leaveActiveClass).toContain('motion-reduce:transition-none')
  })

  it('leaves at once when instant', () => {
    expect(startScreenExitClasses('instant')).toEqual({
      leaveActiveClass: '',
      leaveToClass: ''
    })
  })
})
