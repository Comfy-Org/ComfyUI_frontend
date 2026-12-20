import { describe, expect, it } from 'vitest'

import {
  adoptLibraryEntry,
  libraryName,
  parsePromptComposition,
  previewPromptSamples,
} from './promptComposition'

describe('local prompt composition', () => {
  it('reads an authoring document without changing local values', () => {
    const document = {
      text: '[[cup]]',
      variables: [{ id: 'cup', label: 'Cup', value: '' }],
    }
    expect(parsePromptComposition(JSON.stringify(document))).toEqual(document)
  })

  it.for([
    'not json',
    'null',
    '{"text":7,"variables":[]}',
    '{"text":"","variables":[{"id":"x","label":"X","value":2}]}',
    '{"text":"","variables":[{"id":"x\\n","label":"X","value":""}]}',
    '{"text":"","variables":[{"id":"x","label":"X","value":""},{"id":"x","label":"Y","value":""}]}',
    '{"text":"","variables":[{"id":"x","label":"X","value":"","batch":"shuffle"}]}',
  ])('rejects malformed authoring data: %s', (raw) => {
    expect(parsePromptComposition(raw)).toBeUndefined()
  })

  it('preserves whitespace, syntax and repeated references without recursive expansion', () => {
    expect(
      previewPromptSamples(
        '  [[subject]]\n[[subject]] {red|blue} <Picture 1>  ',
        [{ id: 'subject', label: 'Renamed', value: '[[other]]' }],
      ),
    ).toEqual({
      status: 'ready',
      texts: ['  [[other]]\n[[other]] {red|blue} <Picture 1>  '],
    })
  })

  it('distinguishes an empty local value from a missing reference', () => {
    const variables = [{ id: 'subject', label: 'Subject', value: '' }]
    expect(previewPromptSamples('[[subject]]!', variables)).toEqual({
      status: 'ready',
      texts: ['!'],
    })
    expect(previewPromptSamples('[[missing]] [[missing]]', variables)).toEqual({
      status: 'unresolved',
      variables: ['missing'],
    })
  })

  it('expands batch variables to one prompt per line of the longest list', () => {
    const variables = [
      {
        id: 'who',
        label: 'Who',
        value: 'knight\n\nwitch\nbard',
        batch: 'hold' as const,
      },
      {
        id: 'where',
        label: 'Where',
        value: 'forest\ncity',
        batch: 'cycle' as const,
      },
      {
        id: 'light',
        label: 'Light',
        value: 'dawn\ndusk',
        batch: 'hold' as const,
      },
      {
        id: 'mood',
        label: 'Mood',
        value: 'a\nb\nc\nd\ne',
        batch: 'random' as const,
      },
      { id: 'note', label: 'Note', value: 'x\ny' },
    ]
    expect(
      previewPromptSamples(
        '[[who]]/[[where]]/[[light]]/[[mood]]/[[note]]',
        variables,
      ),
    ).toEqual({
      status: 'ready',
      texts: [
        'knight/forest/dawn/[[mood]]/x\ny',
        'witch/city/dusk/[[mood]]/x\ny',
        'bard/forest/dusk/[[mood]]/x\ny',
      ],
    })
  })

  it('refuses a batch larger than a run allows', () => {
    const value = Array.from({ length: 65 }, (_, n) => `${n}`).join('\n')
    expect(
      previewPromptSamples('[[n]]', [
        { id: 'n', label: 'N', value, batch: 'hold' },
      ]),
    ).toEqual({ status: 'tooMany', count: 65 })
  })
})

describe('saved variable library', () => {
  it.for([
    ['  red wool  scarf ', 'red_wool_scarf'],
    ['café-2 [x]', 'café-2_x'],
    ['@@!', ''],
  ])('names %j as %j', ([label, name]) => {
    expect(libraryName(label)).toBe(name)
  })

  it('copies an entry under a free ID and reuses that copy afterwards', () => {
    const document = {
      text: '[[hat]] and [[hat_2]]',
      variables: [{ id: 'hat', label: 'Hat', value: 'cap' }],
    }
    const first = adoptLibraryEntry(document, { name: 'hat', value: 'beret' })
    expect(first.variableId).toBe('hat_3')
    expect(first.document.variables.at(-1)).toEqual({
      id: 'hat_3',
      label: 'hat',
      value: 'beret',
      library: 'hat',
    })
    const edited = {
      ...first.document,
      variables: first.document.variables.map((variable) =>
        variable.id === 'hat_3' ? { ...variable, value: 'fedora' } : variable,
      ),
    }
    const again = adoptLibraryEntry(edited, { name: 'hat', value: 'beret' })
    expect(again).toEqual({ document: edited, variableId: 'hat_3' })
  })
})
