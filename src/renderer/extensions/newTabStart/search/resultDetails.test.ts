import { describe, expect, it } from 'vitest'

import type { TemplateInfo } from '@comfyorg/api-client/templateTypes'

import { formatDownloadSize, templateResultDetailParts } from './resultDetails'

const LABELS: Record<string, string> = {
  'newTabStart.videoGeneration': 'Video generation',
  'newTabStart.imageGeneration': 'Image generation',
  'newTabStart.partner': 'Partner',
}
const UNITS: Record<string, string> = {
  'newTabStart.downloadSize': 'download',
  'newTabStart.sizeGigabytes': 'GB',
  'newTabStart.sizeMegabytes': 'MB',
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
    ...overrides,
  }
}

describe('templateResultDetailParts', () => {
  it.for([
    {
      name: 'generation, download size, and Partner in order',
      sample: template({ categoryType: 'video', openSource: false }),
      downloadBytes: 6.5 * 1024 ** 3,
      expected: ['Video generation', '6.5 GB download', 'Partner'],
    },
    {
      name: 'ignores declared model size when nothing is left to download',
      sample: template({ categoryType: 'video', size: 44.5 * 1024 ** 3 }),
      expected: ['Video generation'],
    },
    {
      name: 'prefers outputs mediaType over categoryType',
      sample: template({
        categoryType: 'video',
        io: { outputs: [{ mediaType: 'image' }] },
      }),
      expected: ['Image generation'],
    },
    {
      name: 'omits generation when only thumbnail mediaType is present',
      sample: template({ mediaType: 'video' }),
      expected: [],
    },
  ])('$name', ({ sample, downloadBytes, expected }) => {
    expect(
      templateResultDetailParts(sample, { downloadBytes, t, locale }).map(
        (part) => part.text,
      ),
    ).toEqual(expected)
  })
})

describe('formatDownloadSize', () => {
  it.for([
    { bytes: 44.5 * 1024 ** 3, locale: 'en', label: '44.5 GB' },
    { bytes: 2 * 1024 ** 3, locale: 'en', label: '2.0 GB' },
    { bytes: 320 * 1024 ** 2, locale: 'en', label: '320 MB' },
    { bytes: 1024, locale: 'en', label: '1 MB' },
    { bytes: 44.5 * 1024 ** 3, locale: 'de', label: '44,5 GB' },
  ])('shows $bytes bytes in $locale as $label', ({ bytes, locale, label }) => {
    expect(formatDownloadSize(bytes, { t, locale })).toBe(label)
  })
})
