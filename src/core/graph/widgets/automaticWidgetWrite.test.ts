import { describe, expect, it } from 'vitest'

import {
  asAutomaticWidgetWrite,
  isAutomaticWidgetWrite,
} from './automaticWidgetWrite'

describe('asAutomaticWidgetWrite', () => {
  it('marks writes only while the callback runs, including after a throw', () => {
    expect(isAutomaticWidgetWrite()).toBe(false)
    const seen = asAutomaticWidgetWrite(() =>
      asAutomaticWidgetWrite(() => isAutomaticWidgetWrite()),
    )
    expect(seen).toBe(true)
    expect(() =>
      asAutomaticWidgetWrite(() => {
        throw new Error('boom')
      }),
    ).toThrow('boom')
    expect(isAutomaticWidgetWrite()).toBe(false)
  })
})
