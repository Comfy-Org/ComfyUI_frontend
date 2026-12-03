import { describe, expect, it, vi } from 'vitest'

import type { PreparedWorkflowTemplate } from '@/platform/workflow/templates/composables/useTemplateWorkflows'

import {
  needsTemplateAssetSetup,
  offersTemplateAssetChoice
} from './templateAssetSetup'

const env = vi.hoisted(() => ({ desktop: false, selfHosted: false }))
vi.mock(import('@/utils/envUtil'), () => ({
  isLocalDesktopHost: () => env.desktop,
  isSelfHostedBrowser: () => env.selfHosted
}))

function prepared(): PreparedWorkflowTemplate {
  return {
    id: 'flux',
    sourceModule: 'default',
    data: { json: {}, strict: false }
  } as unknown as PreparedWorkflowTemplate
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
  it('is false when every model and input asset is present', () => {
    expect(
      needsTemplateAssetSetup(
        prepared(),
        [{ status: 'available' }] as never,
        [{ availability: 'available' }] as never
      )
    ).toBe(false)
  })

  it('is true when a model is missing', () => {
    expect(
      needsTemplateAssetSetup(prepared(), [{ status: 'missing' }] as never, [])
    ).toBe(true)
  })

  it('is true when an input asset is missing', () => {
    expect(
      needsTemplateAssetSetup(prepared(), [], [
        { availability: 'missing' }
      ] as never)
    ).toBe(true)
  })
})
