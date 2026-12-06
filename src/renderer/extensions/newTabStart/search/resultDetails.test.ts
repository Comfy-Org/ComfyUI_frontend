import { describe, expect, it } from 'vitest'

import type { TemplateInfo } from '@comfyorg/api-client/templateTypes'

import { formatDownloadSize, templateResultDetails } from './resultDetails'

const LABELS: Record<string, string> = {
  'newTabStart.videoGeneration': 'Video generation',
  'newTabStart.imageGeneration': 'Image generation',
  'newTabStart.partner': 'Partner'
}
const UNITS: Record<string, string> = {
  'newTabStart.downloadSize': 'download',
  'newTabStart.sizeGigabytes': 'GB',
  'newTabStart.sizeMegabytes': 'MB'
}
const t = (key: string, values?: Record<string, string>) =>
  UNITS[key] ? `${values?.size} ${UNITS[key]}` : (LABELS[key] ?? key)
const locale = 'en'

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
      templateResultDetails(video, {
        downloadBytes: 6.5 * 1024 ** 3,
        t,
        locale
      })
    ).toBe('Video generation · 6.5 GB download · Partner')
  })

  it('ignores the declared model size when nothing is left to download', () => {
    const video = template({ categoryType: 'video', size: 44.5 * 1024 ** 3 })

    expect(templateResultDetails(video, { t, locale })).toBe('Video generation')
  })

  it('reads what it makes from its outputs before its catalog group', () => {
    const sample = template({
      categoryType: 'video',
      io: { outputs: [{ mediaType: 'image' }] }
    })

    expect(templateResultDetails(sample, { t, locale })).toBe(
      'Image generation'
    )
  })

  it('leaves out what the catalog does not say, even with a thumbnail type', () => {
    expect(
      templateResultDetails(template({ mediaType: 'video' }), { t, locale })
    ).toBe('')
  })
})

describe('formatDownloadSize', () => {
  it.for([
    { bytes: 44.5 * 1024 ** 3, label: '44.5 GB' },
    { bytes: 2 * 1024 ** 3, label: '2.0 GB' },
    { bytes: 320 * 1024 ** 2, label: '320 MB' },
    { bytes: 1024, label: '1 MB' }
  ])('shows $bytes bytes as $label', ({ bytes, label }) => {
    expect(formatDownloadSize(bytes, { t, locale })).toBe(label)
  })

  it("formats the number for the user's locale", () => {
    expect(formatDownloadSize(44.5 * 1024 ** 3, { t, locale: 'de' })).toBe(
      '44,5 GB'
    )
  })
})
