import { beforeEach, describe, expect, it, vi } from 'vitest'

import { MIME_ASSET_INFO } from '@/platform/assets/constants/assetDrag'
import {
  extractFilesFromDragEvent,
  getDroppedAsset,
  isUriOnlyDrop,
  parseAssetInfo,
} from '@/platform/assets/integration/assetDrop'

describe('assetDrop', () => {
  describe('extractFilesFromDragEvent', () => {
    beforeEach(() => {})

    it('should return empty array when no dataTransfer', async () => {
      const actual = await extractFilesFromDragEvent(new FakeDragEvent('drop'))
      expect(actual).toEqual([])
    })

    it('should return empty array when dataTransfer has no files', async () => {
      const actual = await extractFilesFromDragEvent(
        new FakeDragEvent('drop', { dataTransfer: new DataTransfer() }),
      )
      expect(actual).toEqual([])
    })

    it('should return single file from dataTransfer', async () => {
      const file = new File([new Uint8Array()], 'workflow.json', {
        type: 'application/json',
      })
      const dataTransfer = new DataTransfer()
      dataTransfer.items.add(file)

      const actual = await extractFilesFromDragEvent(
        new FakeDragEvent('drop', { dataTransfer }),
      )
      expect(actual).toEqual([file])
    })

    it('should return multiple files from dataTransfer', async () => {
      const file1 = new File([new Uint8Array()], 'workflow1.json', {
        type: 'application/json',
      })
      const file2 = new File([new Uint8Array()], 'workflow2.json', {
        type: 'application/json',
      })
      const dataTransfer = new DataTransfer()
      dataTransfer.items.add(file1)
      dataTransfer.items.add(file2)

      const actual = await extractFilesFromDragEvent(
        new FakeDragEvent('drop', { dataTransfer }),
      )
      expect(actual).toEqual([file1, file2])
    })

    it('should filter out synthetic bmp placeholder files', async () => {
      const jsonFile = new File([new Uint8Array()], 'workflow.json', {
        type: 'application/json',
      })
      const bmpFile = new File([''], 'image.bmp', {
        type: 'image/bmp',
      })
      const dataTransfer = new DataTransfer()
      dataTransfer.items.add(jsonFile)
      dataTransfer.items.add(bmpFile)

      const actual = await extractFilesFromDragEvent(
        new FakeDragEvent('drop', { dataTransfer }),
      )
      expect(actual).toEqual([jsonFile])
    })

    it('should keep real bmp files', async () => {
      const bmpFile = new File(['bmp-data'], 'image.bmp', {
        type: 'image/bmp',
      })
      const dataTransfer = new DataTransfer()
      dataTransfer.items.add(bmpFile)

      const actual = await extractFilesFromDragEvent(
        new FakeDragEvent('drop', { dataTransfer }),
      )
      expect(actual).toEqual([bmpFile])
      expect(isUriOnlyDrop(actual[0])).toBe(false)
    })

    it('should return multiple image files from dataTransfer', async () => {
      const imageFile1 = new File([new Uint8Array()], 'image1.png', {
        type: 'image/png',
      })
      const imageFile2 = new File([new Uint8Array()], 'image2.jpg', {
        type: 'image/jpeg',
      })

      const dataTransfer = new DataTransfer()
      dataTransfer.items.add(imageFile1)
      dataTransfer.items.add(imageFile2)

      const actual = await extractFilesFromDragEvent(
        new FakeDragEvent('drop', { dataTransfer }),
      )
      expect(actual).toEqual([imageFile1, imageFile2])
    })

    it('should return files from dataTransfer.items when dataTransfer.files is empty', async () => {
      const file = new File([new Uint8Array()], 'image.png', {
        type: 'image/png',
      })

      const source = new DataTransfer()
      source.items.add(file)

      Object.defineProperty(source, 'files', {
        configurable: true,
        value: new DataTransfer().files,
      })

      const actual = await extractFilesFromDragEvent(
        new FakeDragEvent('drop', { dataTransfer: source }),
      )
      expect(actual).toEqual([file])
    })

    it('should return multiple non-image files from dataTransfer', async () => {
      const file1 = new File([new Uint8Array()], 'file1.txt', {
        type: 'text/plain',
      })
      const file2 = new File([new Uint8Array()], 'file2.txt', {
        type: 'text/plain',
      })

      const dataTransfer = new DataTransfer()
      dataTransfer.items.add(file1)
      dataTransfer.items.add(file2)

      const actual = await extractFilesFromDragEvent(
        new FakeDragEvent('drop', { dataTransfer }),
      )
      expect(actual).toEqual([file1, file2])
    })

    it('should fetch URI and return as File when text/uri-list is present', async () => {
      const uri = 'https://example.com/api/view?filename=test.png&type=input'
      const imageBlob = new Blob([new Uint8Array([0x89, 0x50])], {
        type: 'image/png',
      })
      vi.mocked(fetch).mockResolvedValue(new Response(imageBlob))

      const dataTransfer = new DataTransfer()
      dataTransfer.setData('text/uri-list', uri)

      const actual = await extractFilesFromDragEvent(
        new FakeDragEvent('drop', { dataTransfer }),
      )

      expect(fetch).toHaveBeenCalledOnce()
      expect(actual).toHaveLength(1)
      expect(actual[0]).toBeInstanceOf(File)
      expect(actual[0].type).toBe('image/png')
    })

    it('falls back to a Firefox URI when the only file is a synthetic BMP', async () => {
      const uri = 'https://example.com/api/view?filename=test.png&type=input'
      const imageBlob = new Blob(['image'], { type: 'image/png' })
      vi.mocked(fetch).mockResolvedValue(new Response(imageBlob))

      const dataTransfer = new DataTransfer()
      dataTransfer.items.add(
        new File([], 'placeholder.bmp', { type: 'image/bmp' }),
      )
      dataTransfer.setData('text/x-moz-url', uri)

      const actual = await extractFilesFromDragEvent(
        new FakeDragEvent('drop', { dataTransfer }),
      )

      expect(actual).toHaveLength(1)
      expect(actual[0].type).toBe('image/png')
      expect(actual[0].name).toBe('test.png')
      expect(isUriOnlyDrop(actual[0])).toBe(true)
      expect(fetch).toHaveBeenCalledOnce()
    })

    it('should handle text/x-moz-url type', async () => {
      const uri = 'https://example.com/api/view?filename=test.png&type=input'
      const imageBlob = new Blob([new Uint8Array([0x89, 0x50])], {
        type: 'image/png',
      })
      vi.mocked(fetch).mockResolvedValue(new Response(imageBlob))

      const dataTransfer = new DataTransfer()
      dataTransfer.setData('text/x-moz-url', uri)

      const actual = await extractFilesFromDragEvent(
        new FakeDragEvent('drop', { dataTransfer }),
      )

      expect(fetch).toHaveBeenCalledOnce()
      expect(actual).toHaveLength(1)
    })

    it.for([
      {
        response: 'a 404 JSON error',
        status: 404,
        contentType: 'application/json',
        body: '{"code":"ASSET_NOT_FOUND","message":"Asset not found"}',
        fileTypes: [],
      },
      {
        response: 'a 500 HTML error',
        status: 500,
        contentType: 'text/html',
        body: '<html>Internal Server Error</html>',
        fileTypes: [],
      },
      {
        response: 'a 200 workflow JSON',
        status: 200,
        contentType: 'application/json',
        body: '{"nodes":[],"links":[],"version":0.4}',
        fileTypes: ['application/json'],
      },
    ])(
      'yields files only for an OK response, given $response',
      async ({ status, contentType, body, fileTypes }) => {
        const uri = 'https://example.com/api/assets/asset-1/content'
        vi.mocked(fetch).mockResolvedValue(
          new Response(body, {
            status,
            headers: { 'content-type': contentType },
          }),
        )

        const dataTransfer = new DataTransfer()
        dataTransfer.setData('text/uri-list', uri)

        const actual = await extractFilesFromDragEvent(
          new FakeDragEvent('drop', { dataTransfer }),
        )

        expect(actual.map((file) => file.type)).toEqual(fileTypes)
      },
    )

    it('should return empty array when URI fetch fails', async () => {
      const uri = 'https://example.com/api/view?filename=test.png&type=input'
      vi.mocked(fetch).mockRejectedValue(new TypeError('Failed to fetch'))

      const dataTransfer = new DataTransfer()
      dataTransfer.setData('text/uri-list', uri)

      const actual = await extractFilesFromDragEvent(
        new FakeDragEvent('drop', { dataTransfer }),
      )

      expect(actual).toEqual([])
    })
  })

  describe('getDroppedAsset', () => {
    it('returns the media-card name and URI before the URI is fetched', () => {
      const dataTransfer = new DataTransfer()
      dataTransfer.setData(
        'application/x-comfy-asset-info',
        JSON.stringify({
          filename: 'asset.png',
          display_name: 'My asset',
          attachment_ref: 'stored-asset.png',
          media_kind: 'image',
          preview_url: 'http://localhost/api/assets/asset/content',
        }),
      )
      dataTransfer.setData('text/uri-list', 'http://localhost/api/view?x=1')

      expect(getDroppedAsset(dataTransfer)).toEqual({
        name: 'My asset',
        uri: 'http://localhost/api/view?x=1',
        ref: 'stored-asset.png',
        kind: 'image',
        previewUrl: 'http://localhost/api/assets/asset/content',
      })
    })

    it('returns an existing attachment reference without requiring a URI', () => {
      const dataTransfer = new DataTransfer()
      dataTransfer.setData(
        'application/x-comfy-asset-info',
        JSON.stringify({
          filename: 'asset.mp4',
          attachment_ref: 'stored-asset.mp4',
          media_kind: 'video',
        }),
      )

      expect(getDroppedAsset(dataTransfer)).toEqual({
        name: 'asset.mp4',
        uri: undefined,
        ref: 'stored-asset.mp4',
        kind: 'video',
        previewUrl: undefined,
      })
    })

    it.for([
      {
        uri: 'https://cloud.comfy.org/api/view?filename=ComfyUI_00001_.png&type=output&subfolder=',
        name: 'ComfyUI_00001_.png',
      },
      {
        uri: 'https://image.civitai.com/abc/f54b/original=true/Jab%20v2.jpeg',
        name: 'Jab v2.jpeg',
      },
      { uri: 'https://example.com/', name: 'example.com' },
      { uri: 'https://example.com/a%2Fb.json', name: 'a_b.json' },
      { uri: 'https://example.com/view?filename=a%5Cb.json', name: 'a_b.json' },
    ])(
      'names a URI-only drop from the URI, not the full URL ($uri)',
      ({ uri, name }) => {
        const dataTransfer = new DataTransfer()
        dataTransfer.setData('text/uri-list', uri)

        expect(getDroppedAsset(dataTransfer)).toMatchObject({ name, uri })
      },
    )

    it('names the fetched canvas-drop file from the URI so the workflow name has no URL', async () => {
      const uri =
        'https://image.civitai.com/abc/f54b/original=true/Jab.png?token=1'
      vi.mocked(fetch).mockResolvedValue(
        new Response(new Blob(['{}'], { type: 'image/png' })),
      )
      const dataTransfer = new DataTransfer()
      dataTransfer.setData('text/uri-list', uri)

      const [file] = await extractFilesFromDragEvent(
        new FakeDragEvent('drop', { dataTransfer }),
      )

      expect(file.name).toBe('Jab.png')
    })

    it('keeps an extensionless name and a JSON parser hint', async () => {
      vi.mocked(fetch).mockResolvedValue(
        new Response('{}', {
          headers: { 'Content-Type': 'application/octet-stream' },
        }),
      )
      const dataTransfer = new DataTransfer()
      dataTransfer.setData(
        'text/uri-list',
        'https://example.com/download?filename=download&source=workflow.json',
      )

      const [file] = await extractFilesFromDragEvent(
        new FakeDragEvent('drop', { dataTransfer }),
      )

      expect(file.name).toBe('download')
      expect(file.type).toBe('application/json')
    })

    it('returns undefined when a Media card has no URI', () => {
      const dataTransfer = new DataTransfer()
      dataTransfer.setData(
        'application/x-comfy-asset-info',
        JSON.stringify({ filename: 'asset.png' }),
      )

      expect(getDroppedAsset(dataTransfer)).toBeUndefined()
    })
  })

  describe('parseAssetInfo', () => {
    const baseItem = {
      filename: 'render.png',
      subfolder: 'outputs',
      type: 'output',
    }

    function transferWith(payload: unknown): DataTransfer {
      const dataTransfer = new DataTransfer()
      dataTransfer.setData(MIME_ASSET_INFO, JSON.stringify(payload))
      return dataTransfer
    }

    it('parses a fully enriched drag payload', () => {
      const payload = {
        ...baseItem,
        attachment_ref: 'ref-1',
        media_kind: 'image',
        preview_url: 'https://example.com/p.png',
      }

      expect(parseAssetInfo(transferWith(payload))).toEqual(payload)
    })

    it.for([
      { name: 'attachment_ref', extra: { attachment_ref: '' } },
      { name: 'media_kind', extra: { media_kind: 'hologram' } },
      { name: 'preview_url', extra: { preview_url: 'not a url' } },
    ])('rejects the whole payload when $name is malformed', ({ extra }) => {
      expect(
        parseAssetInfo(transferWith({ ...baseItem, ...extra })),
      ).toBeUndefined()
    })

    it('rejects a payload whose base fields are malformed', () => {
      expect(
        parseAssetInfo(transferWith({ ...baseItem, type: 'bogus' })),
      ).toBeUndefined()
    })

    it('returns undefined for an unparsable payload', () => {
      const dataTransfer = new DataTransfer()
      dataTransfer.setData(MIME_ASSET_INFO, '{not json')

      expect(parseAssetInfo(dataTransfer)).toBeUndefined()
    })
  })
})

class FakeDragEvent extends DragEvent {
  override dataTransfer: DataTransfer | null
  override clientX: number
  override clientY: number

  constructor(
    type: string,
    { dataTransfer, clientX, clientY }: DragEventInit = {},
  ) {
    super(type)
    this.dataTransfer = dataTransfer ?? null
    this.clientX = clientX ?? 0
    this.clientY = clientY ?? 0
  }
}
