import { isHdrImageFilename } from '@comfyorg/shared-frontend-utils/formatUtil'

import { isJxlFile } from '@/utils/mediaUploadUtil'

export interface DroppedFile {
  name: string
  uri?: string
  ref?: string
}

export function getDroppedUri(dataTransfer: DataTransfer): string | undefined {
  const validTypes = ['text/uri-list', 'text/x-moz-url']
  const match = [...dataTransfer.types].find((type) =>
    validTypes.includes(type),
  )
  return match && dataTransfer.getData(match).split('\n')[0]
}

function decodedBasename(pathname: string): string {
  const segment = pathname.split('/').pop() || ''
  try {
    return decodeURIComponent(segment)
  } catch {
    return segment
  }
}

export function fileNameFromUri(uri: string): string {
  try {
    const url = new URL(uri, 'http://localhost')
    const name =
      url.searchParams.get('filename') ||
      decodedBasename(url.pathname) ||
      url.hostname
    return name.replace(/[/\\]/g, '_') || 'download'
  } catch {
    return 'download'
  }
}

function sourceFileName(
  { name, ref }: DroppedFile,
  uri: string,
  responseUrl: string,
): string {
  const resolvedUrl = new URL(responseUrl || uri, 'http://localhost')
  const named = [
    resolvedUrl.searchParams.get('filename'),
    ref,
    decodedBasename(resolvedUrl.pathname),
    name,
  ].find((candidate) => candidate && /\.[a-z0-9]{1,8}$/i.test(candidate))
  return named || name
}

interface FetchDroppedFileOptions {
  signal?: AbortSignal
  nameFromSource?: boolean
  inferJsonType?: boolean
}

export interface OversizedDrop {
  exceedsLimit: number
}

export function fetchDroppedFile(
  asset: DroppedFile,
  options?: FetchDroppedFileOptions & { maxBytes?: never },
): Promise<File | undefined>
export function fetchDroppedFile(
  asset: DroppedFile,
  options: FetchDroppedFileOptions & { maxBytes: number },
): Promise<File | OversizedDrop | undefined>
export async function fetchDroppedFile(
  asset: DroppedFile,
  {
    signal,
    nameFromSource = false,
    inferJsonType = false,
    maxBytes,
  }: FetchDroppedFileOptions & { maxBytes?: number } = {},
): Promise<File | OversizedDrop | undefined> {
  const { name, uri } = asset
  if (!uri) return undefined
  try {
    const response = await fetch(uri, { signal })
    if (!response.ok) return undefined
    const declared = Number(response.headers.get('content-length'))
    if (maxBytes !== undefined && declared > maxBytes) {
      await response.body?.cancel().catch(() => undefined)
      return { exceedsLimit: maxBytes }
    }
    const blob = await response.blob()
    const fileName = nameFromSource
      ? sourceFileName(asset, uri, response.url)
      : name
    let type = blob.type
    if (inferJsonType && (!type || type === 'application/octet-stream')) {
      const source = new URL(response.url || uri, 'http://localhost')
      if (
        source.searchParams.get('source')?.endsWith('.json') ||
        uri.endsWith('.json')
      ) {
        type = 'application/json'
      }
    }
    return withJxlImageType(new File([blob], fileName, { type }))
  } catch {
    return undefined
  }
}

export function getDroppedFiles(dataTransfer: DataTransfer): File[] {
  return Array.from(dataTransfer.files)
    .filter((file) => file.type !== 'image/bmp')
    .map((file) => withJxlImageType(withHdrImageType(file)))
}

function withJxlImageType(file: File) {
  if (file.type === 'image/jxl' || !isJxlFile(file)) return file
  return new File([file], file.name, {
    type: 'image/jxl',
    lastModified: file.lastModified,
  })
}

export function withHdrImageType(file: File): File {
  if (file.type || !isHdrImageFilename(file.name)) return file
  const type = file.name.toLowerCase().endsWith('.hdr')
    ? 'image/vnd.radiance'
    : 'image/x-exr'
  return new File([file], file.name, { type, lastModified: file.lastModified })
}

export function hasImageType({ type }: File): boolean {
  return type.startsWith('image')
}

export function hasAudioType({ type }: File): boolean {
  return type.startsWith('audio')
}

export function hasVideoType({ type }: File): boolean {
  return type.startsWith('video')
}

export function isMediaFile(file: File): boolean {
  return hasImageType(file) || hasAudioType(file) || hasVideoType(file)
}
