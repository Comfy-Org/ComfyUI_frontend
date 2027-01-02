import type { ResultItem } from '@comfyorg/api-client/executionTypes'
import { createNodeLocatorId } from '@comfyorg/graph-model/nodeIdentification'
import { describe, expect, it, vi } from 'vitest'

import { shownOutputAssetId } from '@/platform/assets/integration/shownNodeOutput'
import { useNodeOutputStore } from '@/stores/nodeOutputStore'
import { createMockLGraphNode } from '@/utils/__tests__/litegraphTestUtils'

vi.mock(import('@/scripts/app'))

const saved = (name: string, id?: string): ResultItem => ({
  filename: `${name}.png`,
  subfolder: '',
  type: 'output',
  id,
})
const THREE = [saved('a', 'id-a'), saved('b', 'id-b'), saved('c', 'id-c')]

function image(name: string, type = 'output') {
  const img = new Image()
  img.src = `https://app.example/api/view?filename=${name}.png&subfolder=&type=${type}&res=1024&rand=0.5`
  return img
}

function assetIdOf(
  output: Record<string, unknown> | undefined,
  shown: { imgs?: HTMLImageElement[]; imageIndex?: number | null } = {},
) {
  useNodeOutputStore().setOutputsByLocatorId(
    createNodeLocatorId(null, 7),
    output,
  )
  return shownOutputAssetId(createMockLGraphNode({ id: 7, ...shown }))
}

describe('shownOutputAssetId', () => {
  it.for([
    {
      name: 'the image enlarged on a canvas-drawn node',
      shown: { imgs: [image('a'), image('b'), image('c')], imageIndex: 1 },
      expected: 'id-b',
    },
    {
      name: 'the enlarged image when an earlier one failed to load',
      shown: { imgs: [image('b'), image('c')], imageIndex: 1 },
      expected: 'id-c',
    },
    {
      name: 'the image a Vue node shows',
      shown: { imgs: [image('c')], imageIndex: 2 },
      expected: 'id-c',
    },
    {
      name: 'the first image while a canvas-drawn node shows them all',
      shown: { imgs: [image('a'), image('b'), image('c')], imageIndex: null },
      expected: 'id-a',
    },
    {
      name: 'the first image when the shown one is from an earlier run',
      shown: { imgs: [image('old')], imageIndex: 2 },
      expected: 'id-a',
    },
    {
      name: 'the first image when nothing has loaded',
      shown: {},
      expected: 'id-a',
    },
  ])('picks $name', ({ shown, expected }) => {
    expect(assetIdOf({ images: THREE }, shown)).toBe(expected)
  })

  it('never answers with another file when the shown one has no asset', () => {
    const images = [saved('a', 'id-a'), saved('b')]

    expect(
      assetIdOf({ images }, { imgs: [image('b')], imageIndex: 1 }),
    ).toBeUndefined()
  })

  it('answers nothing when the first file has no asset and none is shown', () => {
    expect(
      assetIdOf({ images: [saved('a'), saved('b', 'id-b')] }),
    ).toBeUndefined()
  })

  it('matches a shown file the server named with its folder', () => {
    const annotated = { ...saved('b', 'id-b'), filename: 'b.png [temp]' }

    expect(
      assetIdOf(
        { images: [saved('a', 'id-a'), annotated] },
        { imgs: [image('b', 'temp')], imageIndex: 1 },
      ),
    ).toBe('id-b')
  })

  it.for([
    {
      name: 'a preview that has an asset',
      output: { images: [{ ...saved('p', 'id-p'), type: 'temp' }] },
      expected: 'id-p',
    },
    {
      name: 'a video',
      output: { video: [{ ...saved('v', 'id-v'), filename: 'v.mp4' }] },
      expected: 'id-v',
    },
    {
      name: 'an audio file next to plain text',
      output: {
        text: ['caption'],
        audio: [{ ...saved('s', 'id-s'), filename: 's.mp3' }],
      },
      expected: 'id-s',
    },
    {
      name: 'an output without an asset',
      output: { images: [saved('a')] },
      expected: undefined,
    },
    {
      name: 'the inputs an image comparison copies',
      output: { a_images: [saved('a', 'id-a')] },
      expected: undefined,
    },
    { name: 'a node that has not run', output: undefined, expected: undefined },
  ])('answers $expected for $name', ({ output, expected }) => {
    expect(assetIdOf(output)).toBe(expected)
  })
})
