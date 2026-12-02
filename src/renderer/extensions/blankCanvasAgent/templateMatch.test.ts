import { describe, expect, it } from 'vitest'

import { createTemplateSearchIndex } from '@comfyorg/shared-frontend-utils/templateSearch'
import type { TemplateInfo } from '@comfyorg/api-client/templateTypes'

import {
  imageInputCount,
  matchCoverage,
  matchTemplates,
  meaningfulTerms
} from './templateMatch'

function template(
  name: string,
  title: string,
  extra: Partial<TemplateInfo> = {}
): TemplateInfo {
  return {
    name,
    title,
    description: '',
    mediaType: 'image',
    mediaSubtype: 'webp',
    ...extra
  }
}

const catalog = [
  template('image_upscale', 'Image Upscale', { tags: ['Upscale', 'Image'] }),
  template('video_i2v', 'Image to Video', {
    tags: ['Video', 'Image to Video'],
    io: {
      inputs: [
        { nodeId: 1, nodeType: 'LoadImage', file: 'a.png', mediaType: 'image' }
      ]
    }
  }),
  template('audio_tts', 'Text to Speech', { tags: ['Audio'] })
]
const index = createTemplateSearchIndex(catalog)
const byName = (name: string) => catalog.find((entry) => entry.name === name)

describe('meaningfulTerms', () => {
  it('drops filler words and plurals', () => {
    expect(meaningfulTerms('Turn my photos into a video')).toEqual([
      'photo',
      'video'
    ])
  })
})

describe('matchCoverage', () => {
  it('is the share of query terms the template mentions', () => {
    expect(matchCoverage(catalog[1], ['image', 'video'])).toBe(1)
    expect(matchCoverage(catalog[1], ['video', 'octopus'])).toBe(0.5)
    expect(matchCoverage(catalog[1], [])).toBe(0)
  })
})

describe('matchTemplates', () => {
  it('marks a full match as strong so Enter opens it', () => {
    const result = matchTemplates(index, byName, 'upscale an image')
    expect(result.matches[0].template.name).toBe('image_upscale')
    expect(result.matches[0].coverage).toBe(1)
    expect(result.strong).toBe(true)
  })

  it('keeps a partial match weak so Enter asks the agent', () => {
    const result = matchTemplates(index, byName, 'a dancing video')
    expect(result.matches[0].template.name).toBe('video_i2v')
    expect(result.strong).toBe(false)
  })

  it('returns nothing when no template fits', () => {
    expect(
      matchTemplates(index, byName, 'a knitted octopus playing saxophone')
    ).toEqual({ matches: [], strong: false, searched: true })
  })

  it('keeps weak hits when the coverage cutoff is off', () => {
    const query = 'video octopus saxophone jazz'

    expect(matchTemplates(index, byName, query).matches).toEqual([])

    const weak = matchTemplates(index, byName, query, { minCoverage: 0 })
    expect(weak.matches.map(({ template }) => template.name)).toContain(
      'video_i2v'
    )
    expect(weak.matches[0]?.coverage).toBe(0.25)
    expect(weak.strong).toBe(false)
  })

  it('returns nothing, unsearched, for a query of filler words', () => {
    expect(matchTemplates(index, byName, 'make it for me')).toEqual({
      matches: [],
      strong: false,
      searched: false
    })
  })
})

describe('imageInputCount', () => {
  it('counts image inputs only', () => {
    expect(imageInputCount(catalog[1])).toBe(1)
    expect(imageInputCount(catalog[0])).toBe(0)
  })

  describe('matchTemplates while the last word is still being typed', () => {
    const byName = (name: string) => catalog.find((t) => t.name === name)

    it('counts a partly typed last word as a prefix', () => {
      const result = matchTemplates(index, byName, 'image to vid')

      expect(result.matches[0]?.template.name).toBe('video_i2v')
      expect(result.strong).toBe(true)
    })

    it('treats the last word as whole once a space follows it', () => {
      const result = matchTemplates(index, byName, 'image to vid ')

      expect(result.strong).toBe(false)
    })
  })
})
