import { z } from 'zod'

import { zTemplateInput } from '@comfyorg/api-client/templateSchema'
import { TemplateIncludeOnDistributionEnum } from '@comfyorg/api-client/templateTypes'
import type { TemplateInfo } from '@comfyorg/api-client/templateTypes'
import type { CatalogTemplatesPage } from '@/platform/workflow/templates/repositories/catalogTemplateSource'

type CatalogTemplateItem = CatalogTemplatesPage['items'][number]

export interface CatalogTemplateInfo extends TemplateInfo {
  sourceModule: 'default'
  category: string
  categoryKey: string
  isPartnerNode: boolean
}

const zTemplateIo = z.object({ inputs: z.array(zTemplateInput).optional() })

const DISTRIBUTIONS: readonly string[] = Object.values(
  TemplateIncludeOnDistributionEnum
)

function isDistribution(
  value: string
): value is TemplateIncludeOnDistributionEnum {
  return DISTRIBUTIONS.includes(value)
}

/** A catalog answer item in the shape the Templates dialog reads. */
export function toCatalogTemplateInfo(
  item: CatalogTemplateItem
): CatalogTemplateInfo {
  const { size, io, includeOnDistributions, category, ...template } = item
  const parsedIo = zTemplateIo.safeParse(io)
  return {
    ...template,
    ...(size !== undefined && { size: Number(size) }),
    ...(io !== undefined && parsedIo.success && { io: parsedIo.data }),
    ...(includeOnDistributions && {
      includeOnDistributions: includeOnDistributions.filter(isDistribution)
    }),
    sourceModule: 'default',
    category: category.title,
    categoryKey: category.key,
    isPartnerNode: item.openSource === false
  }
}
