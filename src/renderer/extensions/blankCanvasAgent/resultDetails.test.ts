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
  key === 'blankCanvasAgent.downloadSize'
    ? `${values?.size} download`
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
  it('says what it makes, what is left to download, then Partner', () => {
    const video = template({ categoryType: 'video', openSource: false })

    expect(
      templateResultDetails(video, { downloadBytes: 6.5 * 1024 ** 3, t })
    ).toBe('Video generation · 6.5 GB download · Partner')
  })

  it('ignores the declared model size when nothing is left to download', () => {
    const video = template({ categoryType: 'video', size: 44.5 * 1024 ** 3 })

    expect(templateResultDetails(video, { t })).toBe('Video generation')
  })

  it('reads what it makes from its outputs before its catalog group', () => {
    const sample = template({
      categoryType: 'video',
      io: { outputs: [{ mediaType: 'image' }] }
    })

    expect(templateResultDetails(sample, { t })).toBe('Image generation')
  })

  it('leaves out what the catalog does not say, even with a thumbnail type', () => {
    expect(templateResultDetails(template({ mediaType: 'video' }), { t })).toBe(
      ''
    )
  })

  it('just says App for apps', () => {
    const app = template({ isApp: true, openSource: false })

    expect(templateResultDetails(app, { downloadBytes: 1024 ** 3, t })).toBe(
      'App'
    )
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
