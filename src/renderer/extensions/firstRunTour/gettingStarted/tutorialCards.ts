import { take, uniqBy } from 'es-toolkit'

import type { TemplateInfo } from '@comfyorg/api-client/templateTypes'
import { productLink } from '@/platform/links/productLink'

export const CURATED_TEMPLATE_IDS = [
  'image_krea2_turbo_t2i',
  'image_z_image_turbo',
  'video_ltx2_3_i2v',
  'video_wan2_2_14B_i2v',
] as const

export const FALLBACK_TEMPLATE_IDS = [
  'templates-image_to_real',
  'image_qwen_image_edit_2509',
  'flux_fill_inpaint_example',
  'video_ltx2_i2v_distilled',
] as const

export function resolveCuratedTemplates<T extends TemplateInfo>(
  store: {
    getTemplateByName: (name: string) => T | undefined
    enhancedTemplates: T[]
    catalogTemplateList?: T[]
  },
  count: number,
): T[] {
  const resolve = (ids: readonly string[]) =>
    ids
      .map((id) => store.getTemplateByName(id))
      .filter((template) => template !== undefined)
  return take(
    uniqBy(
      [
        ...resolve(CURATED_TEMPLATE_IDS),
        ...resolve(FALLBACK_TEMPLATE_IDS),
        ...store.enhancedTemplates,
        ...(store.catalogTemplateList ?? []),
      ],
      (template) => template.name,
    ),
    count,
  )
}

export const TUTORIAL_BADGE_ICON = 'icon-[lucide--graduation-cap]'

export interface TutorialCard {
  id: string
  titleKey: string
  url: string
  thumbnailTemplate: (typeof CURATED_TEMPLATE_IDS)[number]
}

export const tutorialCards: readonly TutorialCard[] = [
  {
    id: 'interface-overview',
    titleKey: 'gettingStarted.tutorials.interfaceOverview',
    url: productLink(
      'https://docs.comfy.org/interface/overview',
      'getting_started_tutorials',
    ),
    thumbnailTemplate: 'image_z_image_turbo',
  },
  {
    id: 'text-to-image',
    titleKey: 'gettingStarted.tutorials.textToImage',
    url: productLink(
      'https://docs.comfy.org/tutorials/basic/text-to-image',
      'getting_started_tutorials',
    ),
    thumbnailTemplate: 'video_ltx2_3_i2v',
  },
  {
    id: 'image-to-image',
    titleKey: 'gettingStarted.tutorials.imageToImage',
    url: productLink(
      'https://docs.comfy.org/tutorials/basic/image-to-image',
      'getting_started_tutorials',
    ),
    thumbnailTemplate: 'video_wan2_2_14B_i2v',
  },
  {
    id: 'inpaint',
    titleKey: 'gettingStarted.tutorials.inpaint',
    url: productLink(
      'https://docs.comfy.org/tutorials/basic/inpaint',
      'getting_started_tutorials',
    ),
    thumbnailTemplate: 'image_krea2_turbo_t2i',
  },
]
