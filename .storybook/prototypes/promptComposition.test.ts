import { describe, expect, it } from 'vitest'

import { previewPromptSamples, promptReferences } from './promptComposition'

describe('local prompt composition', () => {
  it('preserves whitespace, syntax and repeated references without recursive expansion', () => {
    expect(
      previewPromptSamples(
        '  [[subject]]\n[[subject]] {red|blue} <Picture 1>  ',
        [{ id: 'subject', label: 'Renamed', value: '[[other]]' }]
      )
    ).toEqual({
      status: 'ready',
      text: '  [[other]]\n[[other]] {red|blue} <Picture 1>  '
    })
  })

  it('distinguishes an empty local value from a missing reference', () => {
    const variables = [{ id: 'subject', label: 'Subject', value: '' }]
    expect(previewPromptSamples('[[subject]]!', variables)).toEqual({
      status: 'ready',
      text: '!'
    })
    expect(previewPromptSamples('[[missing]] [[missing]]', variables)).toEqual({
      status: 'unresolved',
      variables: ['missing']
    })
  })

  it('recognizes each media type only when syntax assistance is enabled', () => {
    const text =
      '[[image]] <Picture 1> <Video 2> <Audio 1> <Unknown 1> <Picture 1>'
    expect(promptReferences(text, false)).toEqual([
      { token: '[[image]]', variableId: 'image', type: 'STRING' }
    ])
    expect(promptReferences(text, true).map(({ type }) => type)).toEqual([
      'STRING',
      'IMAGE',
      'VIDEO',
      'AUDIO'
    ])
  })
})
