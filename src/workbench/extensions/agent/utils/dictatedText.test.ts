import { describe, expect, it } from 'vitest'

import type { ComposerPrompt } from '@/workbench/extensions/agent/types/composerPrompt'

import { insertDictatedText, spaceDictatedText } from './composerPrompt'

describe('spaceDictatedText', () => {
  it.for([
    ['', 'hello', '', 'hello'],
    ['make', 'it', 'warm', ' it '],
    ['make ', 'it', ' warm', 'it'],
    ['make', 'it', '.', ' it'],
    ['画像を', '明るく', 'して', '明るく'],
  ] as const)('%o + %o + %o', ([before, text, after, expected]) => {
    expect(spaceDictatedText(before, text, after)).toBe(expected)
  })
})

it('shifts only the references that follow the dictated text', () => {
  const prompt: ComposerPrompt = {
    text: 'a b',
    references: [
      { kind: 'workflow', id: '1', name: 'One', textOffset: 2 },
      { kind: 'workflow', id: '2', name: 'Two', textOffset: 2 },
    ],
  }
  const next = insertDictatedText(prompt, 'new', {
    textOffset: 2,
    referenceIndex: 1,
  })
  expect(next.text).toBe('a new b')
  expect(next.references.map(({ textOffset }) => textOffset)).toEqual([2, 6])
})
