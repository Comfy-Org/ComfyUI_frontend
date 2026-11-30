import { describe, expect, it } from 'vitest'

import { iconForFilename, iconForMediaType } from './mediaIconUtil'

describe('iconForMediaType', () => {
  it('maps text and misc fallbacks correctly', () => {
    expect(iconForMediaType('text')).toBe('icon-[lucide--text]')
    expect(iconForMediaType('other')).toBe('icon-[lucide--file]')
  })

  it('preserves existing mappings for core media types', () => {
    expect(iconForMediaType('image')).toBe('icon-[lucide--image]')
    expect(iconForMediaType('video')).toBe('icon-[lucide--video]')
    expect(iconForMediaType('audio')).toBe('icon-[lucide--music]')
    expect(iconForMediaType('3D')).toBe('icon-[lucide--box]')
  })
})

describe('iconForFilename', () => {
  it.for([
    ['photo.png', 'icon-[lucide--image]'],
    ['sky.EXR', 'icon-[lucide--sun]'],
    ['clip.mp4', 'icon-[lucide--video]'],
    ['sound.wav', 'icon-[lucide--music]'],
    ['model.glb', 'icon-[lucide--box]'],
    ['notes.txt', 'icon-[lucide--text]'],
    ['weights.safetensors', 'icon-[lucide--file]'],
    ['README', 'icon-[lucide--file]']
  ])('renders %s with %s', ([filename, expected]) => {
    expect(iconForFilename(filename)).toBe(expected)
  })
})
