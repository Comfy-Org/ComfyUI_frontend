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

/**
 * Catalog fields that say what a template makes. `mediaType` is the
 * thumbnail's type, so it is not used.
 */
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

/**
 * The second line of a template search result: what it makes, the model
 * download it needs on local installs, and Partner. Apps just say App.
 * Anything the catalog does not say is left out.
 */
export function templateResultDetails(
  template: TemplateInfo,
  {
    isCloud,
    t
  }: {
    isCloud: boolean
    t: (key: string, values?: Record<string, string>) => string
  }
): string {
  if (template.isApp) return t('blankCanvasAgent.app')
  const generation = generationKey(template)
  const size = template.size ?? 0
  return [
    generation ? t(`blankCanvasAgent.${generation}`) : undefined,
    !isCloud && size > 0
      ? t('blankCanvasAgent.needsDownload', {
          size: formatDownloadSize(size)
        })
      : undefined,
    template.openSource === false ? t('blankCanvasAgent.partner') : undefined
  ]
    .filter(Boolean)
    .join(' · ')
}
