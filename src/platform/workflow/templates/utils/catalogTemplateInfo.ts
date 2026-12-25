import { zTemplateInput } from '@comfyorg/api-client/templateSchema'
import { TemplateIncludeOnDistributionEnum } from '@comfyorg/api-client/templateTypes'
import type {
  TemplateInfo,
  WorkflowTemplates,
} from '@comfyorg/api-client/templateTypes'
import { z } from 'zod'

import type {
  CatalogTemplatesFullList,
  CatalogTemplatesPage,
} from '@/platform/workflow/templates/repositories/catalogTemplateSource'

type CatalogTemplateItem = CatalogTemplatesPage['items'][number]
type CatalogTemplate =
  CatalogTemplatesFullList['categories'][number]['templates'][number]

interface CatalogTemplateInfo extends TemplateInfo {
  sourceModule: 'default'
  category: string
  categoryKey: string
  isPartnerNode: boolean
}

const zTemplateIo = z.object({ inputs: z.array(zTemplateInput).optional() })

const DISTRIBUTIONS: readonly string[] = Object.values(
  TemplateIncludeOnDistributionEnum,
)

function isDistribution(
  value: string,
): value is TemplateIncludeOnDistributionEnum {
  return DISTRIBUTIONS.includes(value)
}

function toTemplateInfo(catalogTemplate: CatalogTemplate): TemplateInfo {
  const { io, includeOnDistributions, ...template } = catalogTemplate
  const parsedIo = zTemplateIo.safeParse(io)
  return {
    ...template,
    ...(io !== undefined && parsedIo.success && { io: parsedIo.data }),
    ...(includeOnDistributions && {
      includeOnDistributions: includeOnDistributions.filter(isDistribution),
    }),
  }
}

export function toWorkflowTemplates(
  list: CatalogTemplatesFullList,
): WorkflowTemplates[] {
  return list.categories.map(({ templates, ...category }) => ({
    ...category,
    templates: templates.map(toTemplateInfo),
  }))
}

/** A catalog answer item in the shape the Templates dialog reads. */
export function toCatalogTemplateInfo(
  item: CatalogTemplateItem,
): CatalogTemplateInfo {
  const { category, ...template } = item
  return {
    ...toTemplateInfo(template),
    sourceModule: 'default',
    category: category.title,
    categoryKey: category.key,
    isPartnerNode: item.openSource === false,
  }
}
