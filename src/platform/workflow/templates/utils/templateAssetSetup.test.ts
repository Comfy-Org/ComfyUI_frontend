import { describe, expect, it, vi } from 'vitest'

import type { ComfyTemplateInputAsset } from '@comfyorg/comfyui-desktop-bridge-types'
import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'
import type { PreparedWorkflowTemplate } from '@/platform/workflow/templates/composables/useTemplateWorkflows'
import type { ResolvedTemplateModelAvailability } from '@/platform/workflow/templates/utils/templateModelAvailability'

import {
  needsTemplateAssetSetup,
  offersTemplateAssetChoice
} from './templateAssetSetup'

const env = vi.hoisted(() => ({ desktop: false, selfHosted: false }))
vi.mock(import('@/utils/envUtil'), () => ({
  isLocalDesktopHost: () => env.desktop,
  isSelfHostedBrowser: () => env.selfHosted
}))

const SAMPLE = 'kitten.png'
const SOURCE_REVISION = '0123456789abcdef0123456789abcdef01234567'

type Availability = Pick<ResolvedTemplateModelAvailability, 'status'>

function prepared(): PreparedWorkflowTemplate {
  return {
    id: 'flux',
    sourceModule: 'default',
    workflowName: 'Flux',
    controller: new AbortController(),
    data: {
      json: { version: 0.4, nodes: [] },
      strict: false,
      template: undefined
    }
  }
}

function strictWithSample(): PreparedWorkflowTemplate {
  const json: ComfyWorkflowJSON = {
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
        widgets_values_named: { image: SAMPLE, upload: 'image' }
      }
    ]
  }
  return {
    ...prepared(),
    data: {
      strict: true,
      json,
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
              sourceRevision: SOURCE_REVISION
            }
          ]
        }
      }
    }
  }
}

function inputAsset(
  availability: ComfyTemplateInputAsset['availability'],
  filename = SAMPLE
): ComfyTemplateInputAsset {
  return {
    assetId: filename,
    filename,
    mediaType: 'image',
    previewUrl: `https://example.com/${filename}`,
    availability
  }
}

describe('offersTemplateAssetChoice', () => {
  it.for([
    { desktop: true, selfHosted: false, offers: true },
    { desktop: false, selfHosted: true, offers: true },
    { desktop: false, selfHosted: false, offers: false }
  ])(
    'is $offers on desktop=$desktop, self-hosted=$selfHosted',
    ({ desktop, selfHosted, offers }) => {
      env.desktop = desktop
      env.selfHosted = selfHosted
      expect(offersTemplateAssetChoice()).toBe(offers)
    }
  )
})

describe('needsTemplateAssetSetup', () => {
  const available: Availability[] = [{ status: 'installed' }]

  it('is false when every model and input asset is present', () => {
    expect(
      needsTemplateAssetSetup(prepared(), available, [
        inputAsset('present', 'other.png')
      ])
    ).toBe(false)
  })

  it('is true when a model is missing', () => {
    expect(
      needsTemplateAssetSetup(prepared(), [{ status: 'missing' }], [])
    ).toBe(true)
  })

  it('is true when an input asset is missing', () => {
    expect(
      needsTemplateAssetSetup(prepared(), [], [inputAsset('missing')])
    ).toBe(true)
  })

  it('is true when a strict template would still fetch a declared sample input', () => {
    expect(needsTemplateAssetSetup(strictWithSample(), available, [])).toBe(
      true
    )
  })

  it('is false when the declared sample input is already present', () => {
    expect(
      needsTemplateAssetSetup(strictWithSample(), available, [
        inputAsset('present')
      ])
    ).toBe(false)
  })
})
