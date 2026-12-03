import type { TemplateInfo } from '@comfyorg/api-client/templateTypes'

type DetailKey =
  | 'imageGeneration'
  | 'videoGeneration'
  | 'audioGeneration'
  | 'threeDGeneration'

const GENERATION_BY_MEDIA: Record<string, DetailKey> = {
  image: 'imageGeneration',
  video: 'videoGeneration',
  audio: 'audioGeneration',
  '3d': 'threeDGeneration'
}

type OutputHints = {
  io?: { outputs?: { mediaType?: string }[] }
  categoryType?: string
}

function generationKey(template: TemplateInfo): DetailKey | undefined {
  const hints = template as TemplateInfo & OutputHints
  const output =
    hints.io?.outputs?.find((o) => o.mediaType)?.mediaType ?? hints.categoryType
  return output ? GENERATION_BY_MEDIA[output.toLowerCase()] : undefined
}

const GIGABYTE = 1024 ** 3
const MEGABYTE = 1024 ** 2

/** Model download size, such as "44.5 GB" or "320 MB". */
export function formatDownloadSize(bytes: number): string {
  if (bytes >= GIGABYTE) return `${(bytes / GIGABYTE).toFixed(1)} GB`
  return `${Math.max(1, Math.round(bytes / MEGABYTE))} MB`
}

/** A template result's second line: what it makes, what is left to download, Partner. */
export function templateResultDetails(
  template: TemplateInfo,
  {
    downloadBytes,
    t
  }: {
    downloadBytes?: number
    t: (key: string, values?: Record<string, string>) => string
  }
): string {
  const generation = generationKey(template)
  return [
    generation ? t(`newTabStart.${generation}`) : undefined,
    downloadBytes
      ? t('newTabStart.downloadSize', {
          size: formatDownloadSize(downloadBytes)
        })
      : undefined,
    template.openSource === false ? t('newTabStart.partner') : undefined
  ]
    .filter(Boolean)
    .join(' · ')
}
