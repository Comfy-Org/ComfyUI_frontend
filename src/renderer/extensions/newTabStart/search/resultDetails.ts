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
  '3d': 'threeDGeneration',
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

type Translate = (key: string, values?: Record<string, string>) => string

interface FormatOptions {
  t: Translate
  locale: string
}

export function formatDownloadSize(
  bytes: number,
  { t, locale }: FormatOptions,
): string {
  if (bytes >= GIGABYTE) {
    const size = new Intl.NumberFormat(locale, {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    }).format(bytes / GIGABYTE)
    return t('newTabStart.sizeGigabytes', { size })
  }
  const size = new Intl.NumberFormat(locale, {
    maximumFractionDigits: 0,
  }).format(Math.max(1, Math.round(bytes / MEGABYTE)))
  return t('newTabStart.sizeMegabytes', { size })
}

export interface ResultDetailPart {
  kind: 'generation' | 'download' | 'partner'
  text: string
}

export function templateResultDetailParts(
  template: TemplateInfo,
  { downloadBytes, t, locale }: FormatOptions & { downloadBytes?: number },
): ResultDetailPart[] {
  const generation = generationKey(template)
  const parts: ResultDetailPart[] = []
  if (generation)
    parts.push({ kind: 'generation', text: t(`newTabStart.${generation}`) })
  if (downloadBytes)
    parts.push({
      kind: 'download',
      text: t('newTabStart.downloadSize', {
        size: formatDownloadSize(downloadBytes, { t, locale }),
      }),
    })
  if (template.openSource === false)
    parts.push({ kind: 'partner', text: t('newTabStart.partner') })
  return parts
}
