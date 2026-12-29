import { uniqBy } from 'es-toolkit'

import { t } from '@/i18n'
import type { CloudWorkflowGaps } from '@/platform/openOnCloud/cloudWorkflowCheck'
import type { MissingItemsRow } from '@/platform/workspace/customDeploymentPitch'

function gapRow(labelKey: string, names: readonly string[]): MissingItemsRow[] {
  if (names.length === 0) return []
  const [name, ...rest] = names
  return [
    {
      label: t(labelKey, names.length),
      name,
      ...(rest.length > 0 && {
        more: t('deploymentSwitcher.workflowNeedsDeployment.more', {
          count: rest.length,
        }),
        others: rest.join(', '),
      }),
    },
  ]
}

/** What the Cloud check found missing, as rows naming the local node packs, any nodes without a known pack, and the models. */
export function cloudGapRows(
  { nodePacks: nodeTypes, models }: CloudWorkflowGaps,
  packOf: (nodeType: string) => string | null,
): MissingItemsRow[] {
  const packs = new Set<string>()
  const unpacked = new Set<string>()
  for (const nodeType of nodeTypes) {
    const pack = packOf(nodeType)
    if (pack) packs.add(pack)
    else unpacked.add(nodeType)
  }
  return [
    ...gapRow('deploymentSwitcher.workflowNeedsDeployment.missingPacks', [
      ...packs,
    ]),
    ...gapRow('deploymentSwitcher.workflowNeedsDeployment.missingNodes', [
      ...unpacked,
    ]),
    ...gapRow(
      'deploymentSwitcher.workflowNeedsDeployment.missingModels',
      uniqBy(models, (model) => `${model.folder}/${model.name}`).map(
        (model) => model.name,
      ),
    ),
  ]
}
