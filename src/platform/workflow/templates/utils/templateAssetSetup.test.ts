import { describe, expect, it, vi } from 'vitest'

import type { ComfyTemplateInputAsset } from '@comfyorg/comfyui-desktop-bridge-types'
import type { PreparedWorkflowTemplate } from '@/platform/workflow/templates/composables/useTemplateWorkflows'
import type { ResolvedTemplateModelAvailability } from '@/platform/workflow/templates/utils/templateModelAvailability'

import {
  needsTemplateAssetSetup,
  offersTemplateAssetChoice,
} from './templateAssetSetup'

const env = vi.hoisted(() => ({ desktop: false, selfHosted: false }))
vi.mock(import('@/utils/envUtil'), () => ({
  isLocalDesktopHost: () => env.desktop,
  isSelfHostedBrowser: () => env.selfHosted,
}))

const SAMPLE = 'kitten.png'
type Availability = Pick<ResolvedTemplateModelAvailability, 'status'>

function prepared(strict = false): PreparedWorkflowTemplate {
  const base: PreparedWorkflowTemplate = {
    id: 'flux',
    sourceModule: 'default',
    workflowName: 'Flux',
    controller: new AbortController(),
    data: {
      json: { version: 0.4, nodes: [] },
      strict: false,
      template: undefined,
    },
  }
  if (!strict) return base
  return {
    ...base,
    data: {
      strict: true,
      json: {
        version: 0.4,
        last_node_id: 7,
        last_link_id: 0,
        links: [],
        nodes: [
          {
            id: 7,
            type: 'LoadImage',
            pos: [0, 0],
            size: [300, 200],
            flags: {},
            order: 0,
            mode: 0,
            properties: {},
            widgets_values: [SAMPLE, 'image'],
            widgets_values_named: { image: SAMPLE, upload: 'image' },
          },
        ],
      },
      template: {
        name: 'flux',
        mediaType: 'image',
        mediaSubtype: 'webp',
        description: '',
        sourceModule: 'default',
        io: {
          inputs: [
            {
              nodeId: 7,
              nodeType: 'LoadImage',
              file: SAMPLE,
              mediaType: 'image',
              sourceRevision: '0123456789abcdef0123456789abcdef01234567',
            },
          ],
        },
      },
    },
  }
}

function inputAsset(
  availability: ComfyTemplateInputAsset['availability'],
  filename = SAMPLE,
): ComfyTemplateInputAsset {
  return {
    assetId: filename,
    filename,
    mediaType: 'image',
    previewUrl: `https://example.com/${filename}`,
    availability,
  }
}

describe('offersTemplateAssetChoice', () => {
  it.for([
    { desktop: true, selfHosted: false, offers: true },
    { desktop: false, selfHosted: true, offers: true },
    { desktop: false, selfHosted: false, offers: false },
  ])(
    'is $offers on desktop=$desktop, self-hosted=$selfHosted',
    ({ desktop, selfHosted, offers }) => {
      env.desktop = desktop
      env.selfHosted = selfHosted
      expect(offersTemplateAssetChoice()).toBe(offers)
    },
  )
})

describe('needsTemplateAssetSetup', () => {
  const installed: Availability[] = [{ status: 'installed' }]

  it.for([
    {
      name: 'false when every model and input asset is present',
      strict: false,
      availability: installed,
      inputs: [inputAsset('present', 'other.png')],
      expected: false,
    },
    {
      name: 'true when a model is missing',
      strict: false,
      availability: [{ status: 'missing' }] satisfies Availability[],
      inputs: [],
      expected: true,
    },
    {
      name: 'true when an input asset is missing',
      strict: false,
      availability: [] as Availability[],
      inputs: [inputAsset('missing')],
      expected: true,
    },
    {
      name: 'true when a strict template still needs a declared sample input',
      strict: true,
      availability: installed,
      inputs: [],
      expected: true,
    },
    {
      name: 'false when the declared sample input is already present',
      strict: true,
      availability: installed,
      inputs: [inputAsset('present')],
      expected: false,
    },
  ])('is $name', ({ strict, availability, inputs, expected }) => {
    expect(
      needsTemplateAssetSetup(prepared(strict), availability, inputs),
    ).toBe(expected)
  })
})
