import { describe, expect, it } from 'vitest'

import {
  dialogueLanguageSuggestions,
  openDialogueTags,
  promptTokens,
  referenceSuggestions,
  sectionSuggestions,
} from './promptReferenceFormats'

function summarize(text: string, format: string | undefined) {
  return promptTokens(text, new Set(['subject']), format).map(
    ({ text, kind, issue }) =>
      issue ? `${text}:${kind}:${issue}` : `${text}:${kind}`,
  )
}

describe('model reference formats', () => {
  it.for([
    {
      name: 'no format highlights only local variables',
      format: undefined,
      text: '[[subject]] <Picture 1> @Image1 [[gone]]',
      expected: ['[[subject]]:variable', '[[gone]]:variable:missingVariable'],
    },
    {
      name: 'Qwen Edit Plus has three bare picture slots',
      format: 'qwen-edit-plus',
      text: 'Picture 1, Picture 3, Picture 4, Picture 0, Pictures 2',
      expected: [
        'Picture 1:image',
        'Picture 3:image',
        'Picture 4:image:outOfRange',
        'Picture 0:image:outOfRange',
      ],
    },
    {
      name: 'FLUX.2 prose ignores case but not longer words',
      format: 'flux-2',
      text: 'Image 2 and image 12, not image 1x or @image1',
      expected: ['Image 2:image', 'image 12:image'],
    },
    {
      name: 'FLUX 3 counts reference images from zero and boxes from one',
      format: 'flux-3',
      text: '<ref_image_0> in <obj_1> beside <obj_0>',
      expected: [
        '<ref_image_0>:image',
        '<obj_1>:object',
        '<obj_0>:object:outOfRange',
      ],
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
        '<d>:control:unclosed',
      ],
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
        '</d>:control',
      ],
    },
    {
      name: 'partner nodes accept any case',
      format: 'partner-at',
      text: '@image2 @Video1 @AUDIO3 email@Image1',
      expected: ['@image2:image', '@Video1:video', '@AUDIO3:audio'],
    },
    {
      name: 'Kling Omni only resolves lowercase references',
      format: 'kling-omni',
      text: '@Image1 @image2',
      expected: ['@image2:image'],
    },
    {
      name: 'local variables keep text that also looks like a model reference',
      format: 'flux-2',
      text: '[[image 1]] image 2',
      expected: ['[[image 1]]:variable:missingVariable', 'image 2:image'],
    },
  ])('$name', ({ format, text, expected }) => {
    expect(summarize(text, format)).toEqual(expected)
  })

  it.for([
    {
      format: 'minimax-h3',
      query: 'pic2',
      expected: ['<Picture 2>'],
    },
    {
      format: 'minimax-h3',
      query: 'vid',
      expected: ['<Video 1>', '<Video 2>', '<Video 3>'],
    },
    {
      format: 'minimax-h3',
      query: 'Video 4',
      expected: [],
    },
    {
      format: 'minimax-h3',
      query: 'd',
      expected: ['<d>[English] </d>'],
    },
    {
      format: 'qwen-edit-plus',
      query: '',
      expected: ['Picture 1', 'Picture 2', 'Picture 3'],
    },
    {
      format: 'flux-3',
      query: 'ref 0',
      expected: ['<ref_image_0>'],
    },
    {
      format: 'kling-omni',
      query: 'im3',
      expected: ['@image3'],
    },
  ])(
    '$format completes "$query" in the model spelling',
    ({ format, query, expected }) => {
      expect(
        referenceSuggestions(format, query).map(({ insert }) => insert),
      ).toEqual(expected)
    },
  )

  it.for([
    {
      name: 'filters delivery tags by letters across spaces',
      query: 'cl',
      openTags: [],
      expected: [{ insert: '<clears throat>' }],
    },
    {
      name: 'inserts paired tags with the caret between them',
      query: 'wh',
      openTags: [],
      expected: [{ insert: '<whisper></whisper>', caret: 9 }],
    },
    {
      name: 'offers no media references inside a dialogue',
      query: 'pic1',
      openTags: [],
      expected: [],
    },
    {
      name: 'does not reopen a tag that is already open',
      query: 'wh',
      openTags: ['whisper'],
      expected: [],
    },
    {
      name: 'leads with closing tags, innermost first',
      query: '',
      openTags: ['i', 'whisper'],
      expected: [
        { insert: '</whisper>' },
        { insert: '</i>' },
        { insert: '</d>' },
        { insert: '<humming></humming>', caret: 9 },
      ],
    },
    {
      name: 'offers only closing tags after a slash',
      query: '/',
      openTags: ['humming'],
      expected: [{ insert: '</humming>' }, { insert: '</d>' }],
    },
    {
      name: 'filters closing tags by letters',
      query: '/d',
      openTags: ['whisper'],
      expected: [{ insert: '</d>' }],
    },
  ])(
    'inside a MiniMax dialogue, "$query" $name',
    ({ query, openTags, expected }) => {
      expect(
        referenceSuggestions('minimax-h3', query, { openTags })
          .slice(0, expected.length || undefined)
          .map(({ insert, caret }) => ({ insert, caret })),
      ).toEqual(expected)
    },
  )

  it('selects the language placeholder of an inserted dialogue', () => {
    expect(
      referenceSuggestions('minimax-h3', 'd').find(
        ({ insert }) => insert === '<d>[English] </d>',
      ),
    ).toMatchObject({ caret: 4, selectionEnd: 11 })
  })

  it('offers no closing tags outside a dialogue', () => {
    expect(referenceSuggestions('minimax-h3', '/d')).toEqual([])
  })

  it('completes references in a format without dialogues even after <d>', () => {
    expect(
      referenceSuggestions('qwen-image-2.1', 'image2', { openTags: [] }).map(
        ({ insert }) => insert,
      ),
    ).toEqual(['<image2>'])
  })

  it.for([
    { text: '<d>[English] hi <', caret: 17, expected: [] },
    { text: '<d>[English] hi</d> <', caret: 21, expected: undefined },
    { text: '<d>[English] <</d>', caret: 14, expected: [] },
    { text: 'before <<d>hi</d>', caret: 8, expected: undefined },
    {
      text: '<d>[English] <i><whisper>a</whisper> <whisper>b <',
      caret: 49,
      expected: ['i', 'whisper'],
    },
    { text: '<d>[English] <pause> <i>a</i> <', caret: 31, expected: [] },
  ])(
    'finds open dialogue tags $expected at caret $caret in "$text"',
    ({ text, caret, expected }) => {
      expect(openDialogueTags(text, caret)).toEqual(expected)
    },
  )

  it.for([
    { text: 'sum', caret: 3, expected: ['summary: '] },
    { text: 'A cat\n  de', caret: 10, expected: ['detailed_description: '] },
    { text: 'A cat, sum', caret: 10, expected: [] },
    { text: 'a summ', caret: 6, expected: [] },
    { text: '<d>[English]\nsum', caret: 16, expected: [] },
    { text: 'sum\nlater', caret: 3, expected: ['summary: '] },
  ])(
    'completes headings for "$text" at caret $caret',
    ({ text, caret, expected }) => {
      expect(
        sectionSuggestions('minimax-h3', text, caret).map(
          ({ insert }) => insert,
        ),
      ).toEqual(expected)
    },
  )

  it('completes no headings in a format without sections', () => {
    expect(sectionSuggestions('qwen-image-2.1', 'sum', 3)).toEqual([])
  })

  it.for([
    {
      text: '<d>[sp] hi</d>',
      caret: 6,
      expected: [{ insert: '[Spanish]', caret: 10 }],
    },
    {
      text: '<d>[Ja]</d>',
      caret: 6,
      expected: [{ insert: '[Japanese]', caret: 10 }],
    },
    { text: 'x <d>[ko', caret: 8, expected: [{ insert: '[Korean] ' }] },
    { text: 'see [sp', caret: 7, expected: [] },
    { text: '<d>[[sp', caret: 7, expected: [] },
    { text: '<d>[sp1', caret: 7, expected: [] },
  ])(
    'completes dialogue languages for "$text" at caret $caret',
    ({ text, caret, expected }) => {
      const query = text.slice(text.lastIndexOf('[', caret - 1) + 1, caret)
      expect(
        dialogueLanguageSuggestions('minimax-h3', query, {
          value: text,
          caret,
        }).map(({ insert, caret }) => ({ insert, caret })),
      ).toEqual(expected.map((item) => ({ caret: undefined, ...item })))
    },
  )

  it('completes no dialogue languages outside MiniMax H3', () => {
    expect(
      dialogueLanguageSuggestions('qwen-image-2.1', '', {
        value: '<d>[',
        caret: 4,
      }),
    ).toEqual([])
  })
})
