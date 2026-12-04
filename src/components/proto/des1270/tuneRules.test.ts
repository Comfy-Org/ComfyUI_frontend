import { describe, expect, it } from 'vitest'

import { MILESTONES } from './des1270Milestones'
import { inapplicable } from './tuneRules'

const preset = (id: string) =>
  MILESTONES.find((milestone) => milestone.id === id)!.preset

/** What main looked like before the MVP: no ✦ and no canvas pins. */
const buttonOff = () => ({
  ...preset('threads'),
  reveal: 'off' as const,
  pinStyle: 'bubble' as const,
  examplePrompts: 'off' as const,
  canvasPins: 'off' as const,
  nodeMenuAsk: 'off' as const,
  chatLanding: 'off' as const,
  historyTiles: 'rows' as const
})

describe('tune rows that cannot apply', () => {
  it('hides everything about the mini composer while the ✦ is off', () => {
    expect([...inapplicable(buttonOff())]).toEqual(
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
    expect(inapplicable(buttonOff()).has('sendTo')).toBe(false)
  })

  it('hides the toolbar fill for the hover ✦', () => {
    expect(
      inapplicable({ ...preset('threads'), reveal: 'hover' }).has('toolbarFill')
    ).toBe(true)
  })

  it('hides action prompts but keeps the pin rows when sending to the panel chat', () => {
    const hidden = inapplicable({ ...preset('threads'), sendTo: 'panelChat' })
    expect(hidden.has('actionPrompts')).toBe(true)
    expect(hidden.has('cardComposer')).toBe(true)
    expect(hidden.has('threadSurface')).toBe(true)
    expect(hidden.has('canvasPins')).toBe(false)
    expect(hidden.has('pinStyle')).toBe(false)
  })

  it('hides nothing for Agent threads', () => {
    expect(inapplicable(preset('threads')).size).toBe(0)
  })
})
