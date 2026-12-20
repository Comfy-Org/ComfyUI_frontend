import { describe, expect, it, vi } from 'vitest'

import { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { MIME_ASSET_INFO } from '@/platform/assets/constants/assetDrag'

import { useNodeDragAndDrop } from './useNodeDragAndDrop'

function createFile(name: string, type = 'image/png'): File {
  return new File(['data'], name, { type })
}

function createItemsOnlyDataTransfer(file: File): DataTransfer {
  const source = new DataTransfer()
  source.items.add(file)

  Object.defineProperty(source, 'files', {
    configurable: true,
    value: new DataTransfer().files,
  })

  return source
}

function createUriTransferWithBmpPlaceholder(): DataTransfer {
  const dataTransfer = new DataTransfer()
  dataTransfer.items.add(
    new File([''], 'placeholder.bmp', { type: 'image/bmp' }),
  )
  dataTransfer.setData('text/uri-list', 'https://example.com/image.png')
  return dataTransfer
}

function createDragEvent(options: {
  files?: File[]
  types?: string[]
  uri?: string
  uriType?: 'text/uri-list' | 'text/x-moz-url'
  assetInfo?: string
}): DragEvent {
  const {
    files = [],
    types = [],
    uri = '',
    uriType = 'text/uri-list',
    assetInfo = '',
  } = options
  const data: Record<string, string> = {
    [uriType]: uri,
    [MIME_ASSET_INFO]: assetInfo,
  }
  const dataTransfer = new DataTransfer()
  for (const file of files) dataTransfer.items.add(file)
  for (const type of types) dataTransfer.setData(type, data[type] ?? '')
  return Object.assign(new MouseEvent('drop'), { dataTransfer })
}

describe('useNodeDragAndDrop', () => {
  it('onDragOver detects file items by default', () => {
    const node = new LGraphNode('test')
    useNodeDragAndDrop(node, { onDrop: vi.fn().mockResolvedValue([]) })

    const isDragging = node.onDragOver?.(
      createDragEvent({ files: [createFile('image.png')] }),
    )

    expect(isDragging).toBe(true)
  })

  it('onDragOver delegates to custom handler result', () => {
    const node = new LGraphNode('test')
    const onDragOver = vi.fn().mockReturnValue(false)

    useNodeDragAndDrop(node, {
      onDrop: vi.fn().mockResolvedValue([]),
      onDragOver,
    })

    const isDragging = node.onDragOver?.(
      createDragEvent({ files: [createFile('image.png')] }),
    )

    expect(onDragOver).toHaveBeenCalledTimes(1)
    expect(isDragging).toBe(false)
  })

  it('onDragOver returns false when file items do not pass the file filter', () => {
    const node = new LGraphNode('test')
    useNodeDragAndDrop(node, {
      onDrop: vi.fn().mockResolvedValue([]),
      fileFilter: (file) => file.type === 'image/png',
    })

    const isDragging = node.onDragOver?.(
      createDragEvent({
        files: [createFile('workflow.json', 'application/json')],
      }),
    )

    expect(isDragging).toBe(false)
  })

  it('onDragOver accepts opaque native file items before files are available', () => {
    const node = new LGraphNode('test')
    useNodeDragAndDrop(node, { onDrop: vi.fn().mockResolvedValue([]) })

    // Simulate protected drag data: a file item exists, but its payload
    // and the FileList are unavailable until drop.
    const dataTransfer = createItemsOnlyDataTransfer(createFile('image.png'))
    vi.spyOn(dataTransfer.items[0], 'getAsFile').mockReturnValue(null)
    const isDragging = node.onDragOver?.(
      Object.assign(new MouseEvent('dragover'), { dataTransfer }),
    )

    expect(isDragging).toBe(true)
  })

  it('onDragOver returns true for uri list drops without file items', () => {
    const node = new LGraphNode('test')
    useNodeDragAndDrop(node, { onDrop: vi.fn().mockResolvedValue([]) })

    const isDragging = node.onDragOver?.(
      createDragEvent({ types: ['text/uri-list'] }),
    )

    expect(isDragging).toBe(true)
  })

  it('onDragOver accepts Firefox URI drops without file items', () => {
    const node = new LGraphNode('test')
    useNodeDragAndDrop(node, { onDrop: vi.fn().mockResolvedValue([]) })

    const isDragging = node.onDragOver?.(
      createDragEvent({
        types: ['text/x-moz-url'],
        uriType: 'text/x-moz-url',
        uri: `${location.origin}/api/file?filename=uri.png\nURI title`,
      }),
    )

    expect(isDragging).toBe(true)
  })

  it('onDragOver returns false when drag event has no items', () => {
    const node = new LGraphNode('test')
    useNodeDragAndDrop(node, { onDrop: vi.fn().mockResolvedValue([]) })

    const isDragging = node.onDragOver?.(
      Object.assign(new MouseEvent('dragover'), { dataTransfer: null }),
    )

    expect(isDragging).toBe(false)
    expect(node.onDragOver?.(createDragEvent({}))).toBe(false)
  })

  it('onDragDrop calls onDrop with filtered files', async () => {
    const onDrop = vi.fn().mockResolvedValue([])
    const node = new LGraphNode('test')
    const keep = createFile('keep.png')
    const skip = createFile('skip.jpg', 'image/jpeg')

    useNodeDragAndDrop(node, {
      onDrop,
      fileFilter: (file) => file.type === 'image/png',
    })

    const result = await node.onDragDrop?.(
      createDragEvent({ files: [keep, skip] }),
    )

    expect(result).toBe(true)
    expect(onDrop).toHaveBeenCalledWith([keep])
  })

  it('onDragDrop calls onDrop with files from dataTransfer.items when files is empty', async () => {
    const onDrop = vi.fn().mockResolvedValue([])
    const node = new LGraphNode('test')

    useNodeDragAndDrop(node, {
      onDrop,
      fileFilter: (file) => file.name.endsWith('.png'),
    })

    const file = new File([''], 'image.png', { type: '' })
    const event = Object.assign(new MouseEvent('drop'), {
      dataTransfer: createItemsOnlyDataTransfer(file),
    })

    await expect(node.onDragDrop?.(event)).resolves.toBe(true)
    expect(onDrop).toHaveBeenCalledWith([file])
  })

  it('onDragDrop ignores bmp placeholders so uri drags are not treated as file-backed', async () => {
    const node = new LGraphNode('test')
    const onDrop = vi.fn().mockResolvedValue([])

    useNodeDragAndDrop(node, { onDrop })

    const event = Object.assign(new MouseEvent('drop'), {
      dataTransfer: createUriTransferWithBmpPlaceholder(),
    })

    await expect(node.onDragDrop?.(event)).resolves.toBe(false)
    expect(onDrop).not.toHaveBeenCalled()
  })

  it('onDragDrop accepts real bmp files', async () => {
    const node = new LGraphNode('test')
    const onDrop = vi.fn().mockResolvedValue([])
    const file = createFile('image.bmp', 'image/bmp')

    useNodeDragAndDrop(node, { onDrop })

    const result = await node.onDragDrop?.(createDragEvent({ files: [file] }))

    expect(result).toBe(true)
    expect(onDrop).toHaveBeenCalledWith([file])
  })

  it.for([
    {
      name: 'sky.exr',
      type: 'image/x-exr',
      itemsOnly: false,
      makeTransfer: (file: File) => {
        const transfer = new DataTransfer()
        transfer.items.add(file)
        return transfer
      },
    },
    {
      name: 'SKY.HDR',
      type: 'image/vnd.radiance',
      itemsOnly: true,
      makeTransfer: createItemsOnlyDataTransfer,
    },
  ])(
    'passes untyped $name through an image filter (itemsOnly=$itemsOnly)',
    async ({ name, type, makeTransfer }) => {
      const onDrop = vi.fn().mockResolvedValue([])
      const node = new LGraphNode('test')
      useNodeDragAndDrop(node, {
        onDrop,
        fileFilter: (file) => file.type.startsWith('image/'),
      })
      const file = new File(['data'], name, { lastModified: 123 })
      const event = Object.assign(new MouseEvent('drop'), {
        dataTransfer: makeTransfer(file),
      })

      await expect(node.onDragDrop?.(event)).resolves.toBe(true)
      expect(onDrop).toHaveBeenCalledWith([
        expect.objectContaining({ name, type, lastModified: 123, size: 4 }),
      ])
    },
  )

  it('onDragDrop returns false for invalid drops', async () => {
    const onDrop = vi.fn().mockResolvedValue([])
    const node = new LGraphNode('test')
    useNodeDragAndDrop(node, { onDrop })

    const result = await node.onDragDrop?.(createDragEvent({}))

    expect(result).toBe(false)
    expect(onDrop).not.toHaveBeenCalled()
  })

  it('onDragDrop claims rejected files when a rejection handler is present', async () => {
    const onReject = vi.fn().mockReturnValue(true)
    const file = createFile('extensionless', 'video/mp4')
    const node = new LGraphNode('test')
    useNodeDragAndDrop(node, {
      onDrop: vi.fn().mockResolvedValue([]),
      fileFilter: () => false,
      onReject,
    })

    const result = await node.onDragDrop?.(createDragEvent({ files: [file] }))

    expect(result).toBe(true)
    expect(onReject).toHaveBeenCalledWith([file])
  })

  it('handles selected rejections without warning on hover', async () => {
    const file = createFile('extensionless', 'video/mp4')
    const onReject = vi.fn().mockReturnValue(true)
    const onDrop = vi.fn().mockResolvedValue([])
    const node = new LGraphNode('test')
    useNodeDragAndDrop(node, {
      onDrop,
      fileFilter: () => false,
      onReject,
      canHandleRejectedFile: (file) =>
        file.type.startsWith('video/') && !file.name.includes('.'),
    })

    const extensionlessEvent = createDragEvent({ files: [file] })
    expect(node.onDragOver?.(extensionlessEvent)).toBe(true)
    expect(onReject).not.toHaveBeenCalled()
    expect(await node.onDragDrop?.(extensionlessEvent)).toBe(true)
    expect(onReject).toHaveBeenCalledWith([file])
    expect(onDrop).not.toHaveBeenCalled()

    const unrelatedFile = createFile('notes.pdf', 'application/pdf')
    const unrelatedEvent = createDragEvent({ files: [unrelatedFile] })
    expect(node.onDragOver?.(unrelatedEvent)).toBe(false)
  })

  it('does not claim a rejected file when the rejection handler declines it', async () => {
    const onReject = vi.fn().mockReturnValue(false)
    const file = createFile('image.png')
    const node = new LGraphNode('test')
    useNodeDragAndDrop(node, {
      onDrop: vi.fn().mockResolvedValue([]),
      fileFilter: () => false,
      onReject,
    })

    const result = await node.onDragDrop?.(createDragEvent({ files: [file] }))

    expect(result).toBe(false)
    expect(onReject).toHaveBeenCalledWith([file])
  })

  it('does not fetch the page for a non-file drop without a uri', async () => {
    const node = new LGraphNode('test')
    useNodeDragAndDrop(node, { onDrop: vi.fn().mockResolvedValue([]) })

    const result = await node.onDragDrop?.(
      createDragEvent({ types: ['text/plain'] }),
    )

    expect(result).toBe(false)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('onDragDrop handles same-origin uri drops without URL.parse', async () => {
    vi.stubGlobal(
      'URL',
      Object.assign(class extends URL {}, { parse: undefined }),
    )
    const onDrop = vi.fn().mockResolvedValue([])
    vi.mocked(fetch).mockResolvedValue(
      new Response(new Blob(['uri'], { type: 'image/png' })),
    )
    const uri = `${location.origin}/api/file?filename=uri.png`

    const node = new LGraphNode('test')
    useNodeDragAndDrop(node, { onDrop })

    const result = await node.onDragDrop?.(
      createDragEvent({ uri, types: ['text/uri-list'] }),
    )

    expect(result).toBe(true)
    expect(fetch).toHaveBeenCalledWith(new URL(uri))
    expect(onDrop).toHaveBeenCalledTimes(1)
    expect(onDrop.mock.calls[0][0][0]).toBeInstanceOf(File)
    expect(onDrop.mock.calls[0][0][0].name).toBe('uri.png')
  })

  it('onDragDrop handles Firefox URI drops and ignores the title line', async () => {
    const onDrop = vi.fn().mockResolvedValue([])
    const fetchSpy = vi
      .mocked(fetch)
      .mockResolvedValue(new Response(new Blob(['uri'], { type: 'image/png' })))
    const uri = `${location.origin}/api/file?filename=uri.png`

    const node = new LGraphNode('test')
    useNodeDragAndDrop(node, { onDrop })

    const result = await node.onDragDrop?.(
      createDragEvent({
        uri: `${uri}\nURI title`,
        uriType: 'text/x-moz-url',
        types: ['text/x-moz-url'],
      }),
    )

    expect(result).toBe(true)
    expect(fetchSpy).toHaveBeenCalledWith(new URL(uri))
    expect(onDrop).toHaveBeenCalledTimes(1)
    expect(onDrop.mock.calls[0][0][0].name).toBe('uri.png')
  })

  it.for([
    { assetInfo: { filename: 'clip.wav' }, name: 'clip.wav' },
    {
      assetInfo: { filename: 'aa7ecf08.wav', display_name: 'clip.wav' },
      name: 'clip.wav',
    },
    {
      assetInfo: { filename: 'clip.wav', display_name: 'renders/clip.wav' },
      name: 'clip.wav',
    },
    {
      assetInfo: { filename: 'aa7ecf08.wav', display_name: 'My clip' },
      name: 'aa7ecf08.wav',
    },
    {
      assetInfo: { filename: 'aa7ecf08.wav', display_name: 'clip.mp3' },
      name: 'aa7ecf08.wav',
    },
    { assetInfo: { filename: 'clip.wav', display_name: '' }, name: 'clip.wav' },
    {
      assetInfo: { filename: 'aa7ecf08.wav', display_name: 'Take.WAV' },
      name: 'Take.WAV',
    },
    {
      assetInfo: { filename: 'aa7ecf08.wav', display_name: '..\\clip.wav' },
      name: 'aa7ecf08.wav',
    },
    {
      assetInfo: { filename: 'aa7ecf08.wav', display_name: 'Take 1: clip.wav' },
      name: 'aa7ecf08.wav',
    },
  ])(
    'onDragDrop names a fetched asset-card file $name from filename $assetInfo.filename and display name "$assetInfo.display_name"',
    async ({ assetInfo, name }) => {
      const onDrop = vi.fn().mockResolvedValue([])
      vi.mocked(fetch).mockResolvedValue(
        new Response(new Blob(['uri'], { type: 'audio/wav' })),
      )

      const node = new LGraphNode('test')
      useNodeDragAndDrop(node, { onDrop })

      const result = await node.onDragDrop?.(
        createDragEvent({
          uri: `${location.origin}/api/assets/asset-1/content`,
          types: ['text/uri-list', MIME_ASSET_INFO],
          assetInfo: JSON.stringify(assetInfo),
        }),
      )

      expect(result).toBe(true)
      expect(onDrop.mock.calls[0][0][0].name).toBe(name)
    },
  )

  it('captures asset drag data before an asynchronous URI recovery', async () => {
    const node = new LGraphNode('test')
    const onDrop = vi.fn().mockResolvedValue([])
    const uri = `${location.origin}/api/assets/asset-1/content`
    vi.mocked(fetch).mockResolvedValueOnce(
      new Response(new Blob(['uri'], { type: 'image/png' })),
    )
    const onResultItemDrop = vi.fn(
      async (_item: unknown, uploadFromUri: () => Promise<boolean>) => {
        await Promise.resolve()
        expect(await uploadFromUri()).toBe(true)
      },
    )
    useNodeDragAndDrop(node, { onDrop, onResultItemDrop })
    const event = createDragEvent({
      uri: `${uri}\nAsset title`,
      uriType: 'text/x-moz-url',
      types: ['text/x-moz-url', MIME_ASSET_INFO],
      assetInfo: JSON.stringify({
        filename: `blake3:${'a'.repeat(64)}`,
        display_name: 'original.png',
      }),
    })

    const result = node.onDragDrop?.(event)
    event.dataTransfer?.clearData()

    await expect(result).resolves.toBe(true)
    expect(onResultItemDrop).toHaveBeenCalledOnce()
    expect(fetch).toHaveBeenCalledWith(new URL(uri))
    expect(onDrop).toHaveBeenCalledOnce()
    expect(onDrop.mock.calls[0][0][0].name).toBe('original.png')
  })

  it('onDragDrop returns false for cross-origin uri drops', async () => {
    const node = new LGraphNode('test')
    const onDrop = vi.fn().mockResolvedValue([])
    useNodeDragAndDrop(node, { onDrop })

    const result = await node.onDragDrop?.(
      createDragEvent({
        uri: 'https://example.com/api/file?filename=uri.png',
        types: ['text/uri-list'],
      }),
    )

    expect(result).toBe(false)
    expect(fetch).not.toHaveBeenCalled()
    expect(onDrop).not.toHaveBeenCalled()
  })

  it('onDragDrop returns false when uri fetch throws', async () => {
    const onDrop = vi.fn().mockResolvedValue([])
    vi.mocked(fetch).mockRejectedValue(new Error('network'))
    const uri = `${location.origin}/api/file?filename=uri.png`

    const node = new LGraphNode('test')
    useNodeDragAndDrop(node, { onDrop })

    const result = await node.onDragDrop?.(
      createDragEvent({ uri, types: ['text/uri-list'] }),
    )

    expect(result).toBe(false)
    expect(onDrop).not.toHaveBeenCalled()
  })

  it('onDragDrop returns false when uri response is invalid or filtered out', async () => {
    const onDrop = vi.fn().mockResolvedValue([])
    const uri = `${location.origin}/api/file?filename=uri.jpg`

    const nodeA = new LGraphNode('test')
    vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 404 }))
    useNodeDragAndDrop(nodeA, { onDrop })
    const badResponseResult = await nodeA.onDragDrop?.(
      createDragEvent({ uri, types: ['text/uri-list'] }),
    )
    expect(badResponseResult).toBe(false)

    const nodeB = new LGraphNode('test')
    vi.mocked(fetch).mockResolvedValueOnce(
      new Response(new Blob(['uri'], { type: 'image/jpeg' })),
    )
    useNodeDragAndDrop(nodeB, {
      onDrop,
      fileFilter: (file) => file.type === 'image/png',
    })
    const filteredOutResult = await nodeB.onDragDrop?.(
      createDragEvent({ uri, types: ['text/uri-list'] }),
    )

    expect(filteredOutResult).toBe(false)
    expect(onDrop).not.toHaveBeenCalled()
  })

  it('onRemoved clears handlers and chains existing onRemoved', () => {
    const previousOnRemoved = vi.fn()
    const node = new LGraphNode('test')
    node.onRemoved = previousOnRemoved

    useNodeDragAndDrop(node, { onDrop: vi.fn().mockResolvedValue([]) })
    expect(node.onDragOver).toBeTypeOf('function')
    expect(node.onDragDrop).toBeTypeOf('function')

    node.onRemoved.call(node)

    expect(previousOnRemoved).toHaveBeenCalledTimes(1)
    expect(node.onDragOver).toBeUndefined()
    expect(node.onDragDrop).toBeUndefined()
  })

  it('onRemoved preserves handlers replaced by another extension', () => {
    const node = new LGraphNode('test')
    useNodeDragAndDrop(node, { onDrop: vi.fn().mockResolvedValue([]) })

    const replacementDragOver = vi.fn()
    const replacementDragDrop = vi.fn()
    node.onDragOver = replacementDragOver
    node.onDragDrop = replacementDragDrop

    node.onRemoved?.call(node)

    expect(node.onDragOver).toBe(replacementDragOver)
    expect(node.onDragDrop).toBe(replacementDragDrop)
  })
})
