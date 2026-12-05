import { describe, expect, it } from 'vitest'

import type { PromptVariableSample } from './promptComposition'
import { previewPromptSamples } from './promptComposition'

const subject: PromptVariableSample = {
  id: 'subject',
  label: 'Product',
  source: 'graph',
  values: ['cup', 'bowl', 'vase'],
  mode: 'hold'
}

describe('prompt composition sample preview', () => {
  it.for([
    { mode: 'hold', prompts: ['cup red', 'bowl blue', 'vase blue'] },
    { mode: 'cycle', prompts: ['cup red', 'bowl blue', 'vase red'] }
  ] as const)('pairs unequal lists using $mode', ({ mode, prompts }) => {
    expect(
      previewPromptSamples('[[subject]] [[color]]', [
        subject,
        {
          id: 'color',
          label: 'Color',
          source: 'snapshot',
          values: ['red', 'blue'],
          mode
        }
      ])
    ).toEqual({ status: 'ready', prompts, total: 3 })
  })

  it('preserves whitespace and literal syntax without recursively expanding values', () => {
    expect(
      previewPromptSamples(
        '  [[subject]]\n[[subject]] {red|blue} <Picture 1>  ',
        [{ ...subject, label: 'Renamed', values: ['[[other]]'] }]
      )
    ).toEqual({
      status: 'ready',
      total: 1,
      prompts: ['  [[other]]\n[[other]] {red|blue} <Picture 1>  ']
    })
  })

  it('reports missing inputs instead of previewing a silently changed prompt', () => {
    expect(
      previewPromptSamples('[[subject]] [[missing]] [[missing]]', [
        { ...subject, values: [] }
      ])
    ).toEqual({ status: 'unresolved', variables: ['subject', 'missing'] })
  })

  it('ignores unused lists and bounds displayed rows without hiding the total', () => {
    expect(previewPromptSamples('plain', [subject])).toEqual({
      status: 'ready',
      prompts: ['plain'],
      total: 1
    })
    const preview = previewPromptSamples('[[subject]]', [
      { ...subject, values: Array.from({ length: 25 }, (_, i) => String(i)) }
    ])
    expect(preview).toMatchObject({ status: 'ready', total: 25 })
    expect(preview.status === 'ready' && preview.prompts).toEqual([
      '0',
      '1',
      '2',
      '3',
      '4',
      '5',
      '6',
      '7',
      '8',
      '9',
      '10',
      '11',
      '12',
      '13',
      '14',
      '15',
      '16',
      '17',
      '18',
      '19'
    ])
  })
})
