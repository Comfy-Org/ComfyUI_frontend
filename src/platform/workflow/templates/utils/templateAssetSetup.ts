import type { ComfyTemplateInputAsset } from '@comfyorg/comfyui-desktop-bridge-types'

import { useSettingStore } from '@/platform/settings/settingStore'
import type { PreparedWorkflowTemplate } from '@/platform/workflow/templates/composables/useTemplateWorkflows'
import { getTemplateInputPlan } from '@/platform/workflow/templates/services/templateInputService'
import {
  getPendingTemplateSampleInputs,
  resolveTemplateInputAssets,
} from '@/platform/workflow/templates/utils/templateInputAssets'
import type { ResolvedTemplateModelAvailability } from '@/platform/workflow/templates/utils/templateModelAvailability'
import { isLocalDesktopHost, isSelfHostedBrowser } from '@/utils/envUtil'

export function offersTemplateAssetChoice(): boolean {
  return isLocalDesktopHost() || isSelfHostedBrowser()
}

export function getPreparedSampleInputs(
  prepared: PreparedWorkflowTemplate,
  inputAssets: readonly ComfyTemplateInputAsset[] = [],
): string[] {
  const { data, sourceModule } = prepared
  const inputs = data.template?.io?.inputs
  if (sourceModule !== 'default' || !data.strict || !inputs?.length) return []

  const { files } = getTemplateInputPlan(
    data.json,
    getPendingTemplateSampleInputs(inputs, inputAssets),
    {
      restoreNamed: useSettingStore().get('Comfy.Workflow.NamedValuesRestore'),
      inputUrls: data.template?.inputUrls,
    },
  )
  return [...files.keys()]
}

export function resolvePreparedInputAssets(
  prepared: PreparedWorkflowTemplate,
): Promise<readonly ComfyTemplateInputAsset[]> {
  return prepared.sourceModule === 'default'
    ? resolveTemplateInputAssets(prepared.id, () => window.__comfyDesktop2)
    : Promise.resolve([])
}

export function needsTemplateAssetSetup(
  prepared: PreparedWorkflowTemplate,
  availability: readonly Pick<ResolvedTemplateModelAvailability, 'status'>[],
  inputAssets: readonly ComfyTemplateInputAsset[],
): boolean {
  return (
    availability.some(({ status }) => status === 'missing') ||
    inputAssets.some(({ availability }) => availability === 'missing') ||
    getPreparedSampleInputs(prepared, inputAssets).length > 0
  )
}
