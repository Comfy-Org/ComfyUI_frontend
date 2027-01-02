import { describe, expect, it, vi } from 'vitest'

import {
  fetchDroppedFile,
  getDroppedFiles,
  hasAudioType,
  hasImageType,
  hasVideoType,
  isMediaFile,
  withHdrImageType,
} from './eventUtils'

describe('hasImageType', () => {
  it('should return true for image types', () => {
    expect(hasImageType({ type: 'image/png' } as File)).toBe(true)
    expect(hasImageType({ type: 'image/jpeg' } as File)).toBe(true)
  })

  it('should return false for non-image types', () => {
    expect(hasImageType({ type: 'audio/mpeg' } as File)).toBe(false)
    expect(hasImageType({ type: 'video/mp4' } as File)).toBe(false)
  })
})

describe('hasAudioType', () => {
  it('should return true for audio types', () => {
    expect(hasAudioType({ type: 'audio/mpeg' } as File)).toBe(true)
    expect(hasAudioType({ type: 'audio/wav' } as File)).toBe(true)
  })

  it('should return false for non-audio types', () => {
    expect(hasAudioType({ type: 'image/png' } as File)).toBe(false)
    expect(hasAudioType({ type: 'video/mp4' } as File)).toBe(false)
  })
})

describe('hasVideoType', () => {
  it('should return true for video types', () => {
    expect(hasVideoType({ type: 'video/mp4' } as File)).toBe(true)
    expect(hasVideoType({ type: 'video/webm' } as File)).toBe(true)
  })

  it('should return false for non-video types', () => {
    expect(hasVideoType({ type: 'audio/mpeg' } as File)).toBe(false)
    expect(hasVideoType({ type: 'image/png' } as File)).toBe(false)
  })
})

describe('isMediaFile', () => {
  it('should return true for image, audio, and video types', () => {
    expect(isMediaFile({ type: 'image/png' } as File)).toBe(true)
    expect(isMediaFile({ type: 'audio/mpeg' } as File)).toBe(true)
    expect(isMediaFile({ type: 'video/mp4' } as File)).toBe(true)
  })

  it('should return false for non-media types', () => {
    expect(isMediaFile({ type: 'text/plain' } as File)).toBe(false)
    expect(isMediaFile({ type: 'application/json' } as File)).toBe(false)
  })
})

describe('withHdrImageType', () => {
  it.for([
    ['sky.exr', 'image/x-exr'],
    ['SKY.HDR', 'image/vnd.radiance'],
  ])('types an untyped %s as %s', ([name, type]) => {
    const typed = withHdrImageType(new File(['data'], name))

    expect(typed.type).toBe(type)
    expect(typed.name).toBe(name)
  })

  it('leaves typed and non-HDR files alone', () => {
    const typed = new File(['data'], 'sky.exr', { type: 'image/x-exr' })
    const other = new File(['data'], 'notes.txt')

    expect(withHdrImageType(typed)).toBe(typed)
    expect(withHdrImageType(other)).toBe(other)
  })
})

describe('getDroppedFiles', () => {
  it('returns an untyped .exr drop as an image', () => {
    const dataTransfer = new DataTransfer()
    dataTransfer.items.add(new File(['data'], 'sky.exr'))

    const [file] = getDroppedFiles(dataTransfer)

    expect(hasImageType(file)).toBe(true)
  })
})

describe('fetchDroppedFile', () => {
  function stubFetch(resolvedUrl: string) {
    const response = new Response(new Blob(['x'], { type: 'image/png' }))
    Object.defineProperty(response, 'url', { value: resolvedUrl })
    vi.mocked(fetch).mockResolvedValue(response)
  }

  it.for([
    [
      'a dotted content hash must not outrank the ref',
      'https://storage/bucket/0123456789abcdef0123456789abcdef.png',
      'cat.png',
    ],
    [
      'nor must an extensionless storage key',
      'https://storage/bucket/0123456789abcdef0123456789abcdef',
      'cat.png',
    ],
  ] as const)('%s', async ([, resolvedUrl, want]) => {
    stubFetch(resolvedUrl)
    const file = await fetchDroppedFile(
      {
        name: 'display label',
        uri: 'https://api/assets/abc/content',
        ref: 'cat.png',
      },
      { nameFromSource: true },
    )
    expect(file?.name).toBe(want)
  })

  it('skips the body when Content-Length exceeds maxBytes', async () => {
    const response = new Response(new Blob(['x']), {
      headers: { 'content-length': '100' },
    })
    const cancel = vi.spyOn(response.body!, 'cancel')
    const blob = vi.spyOn(response, 'blob')
    vi.mocked(fetch).mockResolvedValue(response)
    const file = await fetchDroppedFile(
      { name: 'big.png', uri: '/api/view?filename=big.png' },
      { maxBytes: 10 },
    )
    expect(file).toEqual({ exceedsLimit: 10 })
    expect(cancel).toHaveBeenCalledOnce()
    expect(blob).not.toHaveBeenCalled()
  })

  it('still prefers an explicit filename parameter over everything', async () => {
    stubFetch('https://storage/bucket/deadbeef.png?filename=real%20name.png')
    const file = await fetchDroppedFile(
      {
        name: 'display label',
        uri: 'https://api/assets/abc/content',
        ref: 'cat.png',
      },
      { nameFromSource: true },
    )
    expect(file?.name).toBe('real name.png')
  })

  it('keeps the file when the storage path has a malformed escape', async () => {
    stubFetch('https://storage/bucket/%E0%A4%A')
    const file = await fetchDroppedFile(
      {
        name: 'display label',
        uri: 'https://api/assets/abc/content',
        ref: 'cat.png',
      },
      { nameFromSource: true },
    )
    expect(file?.name).toBe('cat.png')
  })

  it('still yields a file when only the malformed segment could name it', async () => {
    stubFetch('https://storage/bucket/%E0%A4%A.png')
    const file = await fetchDroppedFile(
      {
        name: 'fallback.bin',
        uri: 'https://api/assets/abc/content',
        ref: 'bare-ref',
      },
      { nameFromSource: true },
    )
    expect(file?.name).toBe('%E0%A4%A.png')
  })

  it('falls back to the display label when nothing else carries an extension', async () => {
    stubFetch('https://storage/bucket/deadbeef')
    const file = await fetchDroppedFile(
      {
        name: 'fallback.png',
        uri: 'https://api/assets/abc/content',
        ref: 'bare-ref',
      },
      { nameFromSource: true },
    )
    expect(file?.name).toBe('fallback.png')
  })

  it('keeps the display label as the name by default', async () => {
    stubFetch('https://storage/bucket/deadbeef.png?filename=real%20name.png')
    const file = await fetchDroppedFile({
      name: 'display label',
      uri: 'https://api/assets/abc/content',
      ref: 'cat.png',
    })
    expect(file?.name).toBe('display label')
  })
})

describe('media type helpers', () => {
  it('falls back to filename extension when image MIME type is empty', () => {
    const file = new File([''], 'example.jpg', { type: '' })
    expect(hasImageType(file)).toBe(true)
    expect(isMediaFile(file)).toBe(true)
  })

  it('falls back to extended filename extensions when MIME type is empty', () => {
    expect(hasImageType(new File([''], 'example.heic', { type: '' }))).toBe(
      true,
    )
    expect(hasAudioType(new File([''], 'example.m4a', { type: '' }))).toBe(true)
    expect(hasVideoType(new File([''], 'example.mkv', { type: '' }))).toBe(true)
  })

  it('falls back to filename extension when audio MIME type is empty', () => {
    const file = new File([''], 'example.mp3', { type: '' })
    expect(hasAudioType(file)).toBe(true)
    expect(isMediaFile(file)).toBe(true)
  })

  it('falls back to filename extension when video MIME type is empty', () => {
    const file = new File([''], 'example.mp4', { type: '' })
    expect(hasVideoType(file)).toBe(true)
    expect(isMediaFile(file)).toBe(true)
  })

  it('does not classify unknown extensions as media when MIME type is empty', () => {
    expect(isMediaFile(new File([''], 'example.bin', { type: '' }))).toBe(false)
  })

  it('does not override an explicit non-media MIME with the filename extension', () => {
    const file = new File([''], 'report.jpg', { type: 'application/pdf' })
    expect(hasImageType(file)).toBe(false)
    expect(hasAudioType(file)).toBe(false)
    expect(hasVideoType(file)).toBe(false)
    expect(isMediaFile(file)).toBe(false)
  })
})
