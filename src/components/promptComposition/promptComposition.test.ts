import { describe, expect, it } from 'vitest'

import {
  parsePromptComposition,
  previewPromptSamples
} from './promptComposition'

describe('local prompt composition', () => {
  it('reads an authoring document without changing local values', () => {
    const document = {
      text: '[[cup]]',
      variables: [{ id: 'cup', label: 'Cup', value: '' }]
    }
    expect(parsePromptComposition(JSON.stringify(document))).toEqual(document)
  })

  it.for([
    'not json',
    'null',
    '{"text":7,"variables":[]}',
    '{"text":"","variables":[{"id":"x","label":"X","value":2}]}',
    '{"text":"","variables":[{"id":"x\\n","label":"X","value":""}]}',
    '{"text":"","variables":[{"id":"x","label":"X","value":""},{"id":"x","label":"Y","value":""}]}'
  ])('rejects malformed authoring data: %s', (raw) => {
    expect(parsePromptComposition(raw)).toBeUndefined()
  })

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
})
