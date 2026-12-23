import { describe, expect, it } from 'vitest'

import {
  getMediaSelectionLimits,
  validateComfyNodeDef,
} from '#/schemas/nodeDefSchema'
import type { ComfyNodeDef } from '#/schemas/nodeDefSchema'

const EXAMPLE_NODE_DEF: ComfyNodeDef = {
  input: {
    required: {
      ckpt_name: [['model1.safetensors', 'model2.ckpt'], {}],
    },
  },
  output: ['MODEL', 'CLIP', 'VAE'],
  output_is_list: [false, false, false],
  output_name: ['MODEL', 'CLIP', 'VAE'],
  name: 'CheckpointLoaderSimple',
  display_name: 'Load Checkpoint',
  description: '',
  python_module: 'nodes',
  category: 'loaders',
  output_node: false,
  experimental: false,
  deprecated: false,
}

describe('validateNodeDef', () => {
  it.for([
    { min: 2, max: 1 },
    { max: 21 },
    { max: -1 },
    { min: 0.5 },
    { template: 'invalid' },
    { template: {} },
    {
      template: {
        required: {
          nested: [
            'COMFY_DYNAMICGROUP_V3',
            { min: 1, template: { required: { value: ['STRING', {}] } } },
          ],
        },
      },
    },
    { template: { required: { nested: ['COMFY_AUTOGROW_V3', {}] } } },
    { template: { required: { nested: ['COMFY_DYNAMICCOMBO_V3', {}] } } },
    { template: { required: { value: ['FLOAT', { forceInput: true }] } } },
    { template: { required: { 'bad.name': ['STRING', {}] } } },
    {
      template: {
        required: { value: ['STRING', {}] },
        optional: { value: ['STRING', {}] },
      },
    },
  ])(
    'rejects malformed DynamicGroup definitions at the boundary: %j',
    (options) => {
      expect(
        validateComfyNodeDef(
          {
            ...EXAMPLE_NODE_DEF,
            input: {
              required: {
                rows: [
                  'COMFY_DYNAMICGROUP_V3',
                  {
                    template: { required: { value: ['STRING', {}] } },
                    ...options,
                  },
                ],
              },
            },
          },
          () => {},
        ),
      ).toBeNull()
    },
  )

  it('retains valid DynamicGroup template options and supplies count defaults', () => {
    const template = {
      required: {
        model: [
          'COMBO',
          { remote: { route: '/models', refresh_button: true } },
        ],
      },
      optional: { strength: ['FLOAT', { default: 1 }] },
    }
    const parsed = validateComfyNodeDef({
      ...EXAMPLE_NODE_DEF,
      input: { required: { rows: ['COMFY_DYNAMICGROUP_V3', { template }] } },
    })
    expect(parsed?.input?.required?.rows).toEqual([
      'COMFY_DYNAMICGROUP_V3',
      { template, min: 0, max: 20 },
    ])
  })

  it('accepts a valid node definition', () => {
    expect(validateComfyNodeDef(EXAMPLE_NODE_DEF)).not.toBeNull()
  })

  describe.for([
    [{ ckpt_name: ['foo', { default: 1 }] }, ['foo', { default: 1 }]],
    [{ ckpt_name: ['foo', { bar: 1 }] }, ['foo', { bar: 1 }]],
    [{ ckpt_name: ['INT', { bar: 1 }] }, ['INT', { bar: 1 }]],
    [
      { ckpt_name: ['INT', { default: 0, display: 'color' }] },
      ['INT', { default: 0, display: 'color' }],
    ],
    [{ ckpt_name: [[1, 2, 3], { bar: 1 }] }, [[1, 2, 3], { bar: 1 }]],
    [{ ckpt_name: ['IMAGE'] }, ['IMAGE']],
  ])(
    'validateComfyNodeDef with various input spec formats',
    ([inputSpec, expected]) => {
      it(`accepts input spec format: ${JSON.stringify(inputSpec)}`, () => {
        const parsed = validateComfyNodeDef({
          ...EXAMPLE_NODE_DEF,
          input: {
            required: inputSpec,
          },
        })
        expect(parsed?.input?.required?.ckpt_name).toEqual(expected)
      })
    },
  )

  describe.for([
    [{ ckpt_name: { 'model1.safetensors': 'foo' } }],
    [{ ckpt_name: ['*', ''] }],
    [{ ckpt_name: ['foo', { default: 1 }, { default: 2 }] }],
    [{ ckpt_name: ['INT', { default: '124' }] }],
    [{ ckpt_name: ['FLOAT', { display: 'color' }] }],
  ])('validateComfyNodeDef rejects invalid input specs', ([inputSpec]) => {
    it(`rejects input spec format: ${JSON.stringify(inputSpec)}`, () => {
      expect(
        validateComfyNodeDef({
          ...EXAMPLE_NODE_DEF,
          input: {
            required: inputSpec,
          },
        }),
      ).toBeNull()
    })
  })
})

describe('getMediaSelectionLimits', () => {
  it.for([
    { name: 'no bounds', options: { image_upload: true }, limits: undefined },
    {
      name: 'multi_select without bounds',
      options: { image_upload: true, multi_select: { chip: true } },
      limits: undefined,
    },
    {
      name: 'bounds on a combo without an upload',
      options: { min: 0, max: 2 },
      limits: undefined,
    },
    {
      name: 'min only',
      options: { image_upload: true, min: 0 },
      limits: { min: 0, max: 1 },
    },
    {
      name: 'a min above the single-file default',
      options: { video_upload: true, min: 3 },
      limits: { min: 3, max: 3 },
    },
    {
      name: 'max only',
      options: { animated_image_upload: true, max: 4 },
      limits: { min: 1, max: 4 },
    },
    {
      name: 'both bounds',
      options: { image_upload: true, min: 0, max: 9 },
      limits: { min: 0, max: 9 },
    },
    {
      name: 'an audio upload',
      options: { audio_upload: true, min: 0, max: 3 },
      limits: { min: 0, max: 3 },
    },
    {
      name: 'a 3D model upload',
      options: { mesh_upload: true, max: 2 },
      limits: { min: 1, max: 2 },
    },
    {
      name: 'a core file upload',
      options: { file_upload: true, min: 2 },
      limits: { min: 2, max: 2 },
    },
  ])('resolves $name', ({ options, limits }) => {
    expect(getMediaSelectionLimits(options)).toEqual(limits)
  })
})
