import { describe, expect, it } from 'vitest'

import { MILESTONES } from './des1270Milestones'
import { inapplicable } from './tuneRules'

const preset = (id: string) =>
  MILESTONES.find((milestone) => milestone.id === id)!.preset

describe('tune rows that cannot apply', () => {
  it('hides everything about the mini composer while the ✦ is off', () => {
    expect([...inapplicable(preset('today'))]).toEqual(
      expect.arrayContaining([
        'toolbarFill',
        'composerOpens',
        'composerNodes',
        'examplePrompts',
        'actionPrompts',
        'nodeMenuAsk',
        'pinStyle',
        'pinsControl'
      ])
    )
  })

  it('keeps Send goes to while the ✦ is off, since the panel composer uses it', () => {
    expect(inapplicable(preset('today')).has('sendTo')).toBe(false)
  })

  it('hides the toolbar fill for the hover ✦', () => {
    expect(
      inapplicable({ ...preset('m2'), reveal: 'hover' }).has('toolbarFill')
    ).toBe(true)
  })

  it('hides action prompts but keeps the pin rows when sending to the panel chat', () => {
    const hidden = inapplicable({ ...preset('m2'), sendTo: 'panelChat' })
    expect(hidden.has('actionPrompts')).toBe(true)
    expect(hidden.has('canvasPins')).toBe(false)
    expect(hidden.has('pinStyle')).toBe(false)
  })

  it('hides nothing for M2', () => {
    expect(inapplicable(preset('m2')).size).toBe(0)
  })
})
