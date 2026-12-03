import type { ComfyTemplateInputAsset } from '@comfyorg/comfyui-desktop-bridge-types'
import { useSettingStore } from '@/platform/settings/settingStore'
import type { PreparedWorkflowTemplate } from '@/platform/workflow/templates/composables/useTemplateWorkflows'
import { getTemplateInputPlan } from '@/platform/workflow/templates/services/templateInputService'
import {
  getPendingTemplateSampleInputs,
  resolveTemplateInputAssets
} from '@/platform/workflow/templates/utils/templateInputAssets'
import type { ResolvedTemplateModelAvailability } from '@/platform/workflow/templates/utils/templateModelAvailability'
import { isLocalDesktopHost, isSelfHostedBrowser } from '@/utils/envUtil'

/** Whether this environment lets the user choose which template assets to get. */
export function offersTemplateAssetChoice(): boolean {
  return isLocalDesktopHost() || isSelfHostedBrowser()
}

/** The sample input files a prepared template would still fetch. */
export function getPreparedSampleInputs(
  prepared: PreparedWorkflowTemplate,
  inputAssets: readonly ComfyTemplateInputAsset[] = []
): string[] {
  const { data, sourceModule } = prepared
  const inputs = data.template?.io?.inputs
  if (sourceModule !== 'default' || !data.strict || !inputs?.length) return []

  const { files } = getTemplateInputPlan(
    data.json,
    getPendingTemplateSampleInputs(inputs, inputAssets),
    {
      restoreNamed: useSettingStore().get('Comfy.Workflow.NamedValuesRestore')
    }
  )
  return [...files.keys()]
}

/** The input assets of a prepared template; only default templates have them. */
export function resolvePreparedInputAssets(
  prepared: PreparedWorkflowTemplate
): Promise<readonly ComfyTemplateInputAsset[]> {
  return prepared.sourceModule === 'default'
    ? resolveTemplateInputAssets(prepared.id, () => window.__comfyDesktop2)
    : Promise.resolve([])
}

/**
 * Whether a template opens on the templates dialog's detail view first: a
 * model or input asset is missing, or it has sample inputs to fetch. Only
 * applies where {@link offersTemplateAssetChoice} is true.
 */
export function needsTemplateAssetSetup(
  prepared: PreparedWorkflowTemplate,
  availability: readonly Pick<ResolvedTemplateModelAvailability, 'status'>[],
  inputAssets: readonly ComfyTemplateInputAsset[]
): boolean {
  return (
    availability.some(({ status }) => status === 'missing') ||
    inputAssets.some(({ availability }) => availability === 'missing') ||
    getPreparedSampleInputs(prepared, inputAssets).length > 0
  )
}
