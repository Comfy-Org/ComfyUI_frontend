import { describe, expect, it } from 'vitest'

import { promptTokens, referenceSuggestions } from './promptReferenceFormats'

function summarize(text: string, format: string | undefined) {
  return promptTokens(text, new Set(['subject']), format).map(
    ({ text, kind, issue }) =>
      issue ? `${text}:${kind}:${issue}` : `${text}:${kind}`
  )
}

describe('model reference formats', () => {
  it.for([
    {
      name: 'no format highlights only local variables',
      format: undefined,
      text: '[[subject]] <Picture 1> @Image1 [[gone]]',
      expected: ['[[subject]]:variable', '[[gone]]:variable:missingVariable']
    },
    {
      name: 'Qwen Edit Plus has three bare picture slots',
      format: 'qwen-edit-plus',
      text: 'Picture 1, Picture 3, Picture 4, Picture 0, Pictures 2',
      expected: [
        'Picture 1:image',
        'Picture 3:image',
        'Picture 4:image:outOfRange',
        'Picture 0:image:outOfRange'
      ]
    },
    {
      name: 'FLUX.2 prose ignores case but not longer words',
      format: 'flux-2',
      text: 'Image 2 and image 12, not image 1x or @image1',
      expected: ['Image 2:image', 'image 12:image']
    },
    {
      name: 'FLUX 3 counts reference images from zero and boxes from one',
      format: 'flux-3',
      text: '<ref_image_0> in <obj_1> beside <obj_0>',
      expected: [
        '<ref_image_0>:image',
        '<obj_1>:object',
        '<obj_0>:object:outOfRange'
      ]
    },
    {
      name: 'MiniMax H3 separates media counters and checks dialogue tags',
      format: 'minimax-h3',
      text: '<Picture 12> <Video 4> <Audio 6> <Subject 2> <d>[English] hi<scenetrans></d> <d>left open',
      expected: [
        '<Picture 12>:image',
        '<Video 4>:video:outOfRange',
        '<Audio 6>:audio',
        '<Subject 2>:subject',
        '<d>:control',
        '<scenetrans>:control',
        '</d>:control',
        '<d>:control:unclosed'
      ]
    },
    {
      name: 'MiniMax H3 marks dialogue tags, warns on open pairs and finds headings',
      format: 'minimax-h3',
      text: 'summary: A cup\n  detailed_description : more\nnot summary: x <pause>\n<d>[English] <whisper>hi</whisper> <pause> <i>oh <smacks lips> <shout></d>',
      expected: [
        'summary::section',
        'detailed_description ::section',
        '<d>:control',
        '<whisper>:control',
        '</whisper>:control',
        '<pause>:control',
        '<i>:control:openTag',
        '<smacks lips>:control',
        '</d>:control'
      ]
    },
    {
      name: 'partner nodes accept any case',
      format: 'partner-at',
      text: '@image2 @Video1 @AUDIO3 email@Image1',
      expected: ['@image2:image', '@Video1:video', '@AUDIO3:audio']
    },
    {
      name: 'Kling Omni only resolves lowercase references',
      format: 'kling-omni',
      text: '@Image1 @image2',
      expected: ['@image2:image']
    },
    {
      name: 'local variables keep text that also looks like a model reference',
      format: 'flux-2',
      text: '[[image 1]] image 2',
      expected: ['[[image 1]]:variable:missingVariable', 'image 2:image']
    }
  ])('$name', ({ format, text, expected }) => {
    expect(summarize(text, format)).toEqual(expected)
  })

  it.for([
    {
      format: 'minimax-h3',
      query: 'pic2',
      expected: ['<Picture 2>']
    },
    {
      format: 'minimax-h3',
      query: 'vid',
      expected: ['<Video 1>', '<Video 2>', '<Video 3>']
    },
    {
      format: 'minimax-h3',
      query: 'Video 4',
      expected: []
    },
    {
      format: 'minimax-h3',
      query: 'd',
      expected: ['<d>[English] </d>']
    },
    {
      format: 'qwen-edit-plus',
      query: '',
      expected: ['Picture 1', 'Picture 2', 'Picture 3']
    },
    {
      format: 'flux-3',
      query: 'ref 0',
      expected: ['<ref_image_0>']
    },
    {
      format: 'kling-omni',
      query: 'im3',
      expected: ['@image3']
    }
  ])(
    '$format completes "$query" in the model spelling',
    ({ format, query, expected }) => {
      expect(
        referenceSuggestions(format, query).map(({ insert }) => insert)
      ).toEqual(expected)
    }
  )
})
