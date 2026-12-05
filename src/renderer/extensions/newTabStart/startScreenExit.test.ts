import { describe, expect, it } from 'vitest'

import { releaseLeavingScreen, startScreenExitClasses } from './startScreenExit'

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

describe('releaseLeavingScreen', () => {
  it('makes the leaving screen inert, so clicks during the fade reach the canvas', () => {
    const screen = document.createElement('div')

    releaseLeavingScreen(screen)

    expect(screen.inert).toBe(true)
  })
})
