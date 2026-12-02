import { describe, expect, it } from 'vitest'

import type { TemplateInfo } from '@comfyorg/api-client/templateTypes'

import { formatDownloadSize, templateResultDetails } from './resultDetails'

const LABELS: Record<string, string> = {
  'blankCanvasAgent.app': 'App',
  'blankCanvasAgent.videoGeneration': 'Video generation',
  'blankCanvasAgent.imageGeneration': 'Image generation',
  'blankCanvasAgent.partner': 'Partner'
}
const t = (key: string, values?: Record<string, string>) =>
  key === 'blankCanvasAgent.needsDownload'
    ? `Needs ${values?.size}`
    : (LABELS[key] ?? key)

type SampleTemplate = Partial<TemplateInfo> & {
  categoryType?: string
  io?: { outputs?: { mediaType?: string }[] }
}

function template(overrides: SampleTemplate): TemplateInfo {
  return {
    name: 'sample',
    mediaType: 'image',
    mediaSubtype: 'webp',
    description: '',
    ...overrides
  }
}

describe('templateResultDetails', () => {
  it('says what it makes, the download it needs locally, then Partner', () => {
    const video = template({
      categoryType: 'video',
      size: 44.5 * 1024 ** 3,
      openSource: false
    })

    expect(templateResultDetails(video, { isCloud: false, t })).toBe(
      'Video generation · Needs 44.5 GB · Partner'
    )
  })

  it('leaves the download size out on Cloud', () => {
    const video = template({ categoryType: 'video', size: 44.5 * 1024 ** 3 })

    expect(templateResultDetails(video, { isCloud: true, t })).toBe(
      'Video generation'
    )
  })

  it('reads what it makes from its outputs before its catalog group', () => {
    const sample = template({
      categoryType: 'video',
      io: { outputs: [{ mediaType: 'image' }] }
    })

    expect(templateResultDetails(sample, { isCloud: true, t })).toBe(
      'Image generation'
    )
  })

  it('leaves out what the catalog does not say, even with a thumbnail type', () => {
    expect(
      templateResultDetails(template({ mediaType: 'video' }), {
        isCloud: false,
        t
      })
    ).toBe('')
  })

  it('just says App for apps', () => {
    const app = template({ isApp: true, openSource: false, size: 1024 ** 3 })

    expect(templateResultDetails(app, { isCloud: false, t })).toBe('App')
  })
})

describe('formatDownloadSize', () => {
  it.for([
    { bytes: 44.5 * 1024 ** 3, label: '44.5 GB' },
    { bytes: 320 * 1024 ** 2, label: '320 MB' }
  ])('shows $bytes bytes as $label', ({ bytes, label }) => {
    expect(formatDownloadSize(bytes)).toBe(label)
  })
})
