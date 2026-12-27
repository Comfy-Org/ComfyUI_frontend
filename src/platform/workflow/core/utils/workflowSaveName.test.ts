import { describe, expect, it } from 'vitest'

import { normalizeWorkflowSaveName } from './workflowSaveName'

describe('normalizeWorkflowSaveName', () => {
  it.for([
    { input: 'my-workflow', expected: 'my-workflow' },
    { input: 'v1.2 final', expected: 'v1.2 final' },
    { input: 'folder/my-workflow', expected: 'folder/my-workflow' },
    {
      input: 'Krea 2 Turbo + Dual LoRA.',
      expected: 'Krea 2 Turbo + Dual LoRA',
    },
    { input: 'aivideo...', expected: 'aivideo' },
    { input: '08..ref2pair pose', expected: '08.ref2pair pose' },
    {
      input: ' Ideogram 4.6.     Dojo-Garden 3D jedöns ....',
      expected: 'Ideogram 4.6.     Dojo-Garden 3D jedöns',
    },
    { input: '.hidden', expected: 'hidden' },
    { input: '/video//clip', expected: 'video/clip' },
    { input: 'sheets/../stills/pose', expected: 'sheets/stills/pose' },
    { input: 'scene: take 2?', expected: 'scene_ take 2_' },
    { input: 'a*b"c<d>e|f', expected: 'a_b_c_d_e_f' },
    { input: 'tab\tname', expected: 'tab_name' },
    { input: 'folder\\sub\\flow', expected: 'folder/sub/flow' },
    {
      input: 'https://cloud.comfy.org/api/view?filename=a.png',
      expected: 'https_/cloud.comfy.org/api/view_filename=a.png',
    },
  ])('cleans "$input" to "$expected"', ({ input, expected }) => {
    const result = normalizeWorkflowSaveName(input)

    expect(result).toBe(expected)
    expect(result).not.toContain('..')
    expect(result).not.toMatch(/[\\:*?"<>|]/)
  })

  it.for(['', '   ', '....', ' / . / ', ' \\ . \\ '])(
    'returns null when "%s" leaves no usable name',
    (input) => {
      expect(normalizeWorkflowSaveName(input)).toBeNull()
    },
  )
})
