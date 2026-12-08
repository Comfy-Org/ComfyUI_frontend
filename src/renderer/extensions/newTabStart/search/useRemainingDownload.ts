import { onScopeDispose, ref, watch } from 'vue'
import type { Ref } from 'vue'

import type { TemplateInfo } from '@comfyorg/api-client/templateTypes'
import { reportError } from '@comfyorg/telemetry/reportError'
import { useTemplateModelAvailability } from '@/platform/workflow/templates/composables/useTemplateModelAvailability'
import { resolveTemplateModelMetadata } from '@/platform/workflow/templates/utils/templateModelMetadata'
import { extractTemplateModelRequirementDetails } from '@/platform/workflow/templates/utils/templateModelRequirements'
import {
  deriveTemplateModelSetup,
  remainingModelDownloadTotal
} from '@/platform/workflow/templates/utils/templateModelSetup'
import { isModelDownloadable } from '@/platform/workflowErrors/missingModel/missingModelDownload'
import { api } from '@/scripts/api'
import { useModelStore } from '@/stores/modelStore'
import { isLocalDesktopHost, isSelfHostedBrowser } from '@/utils/envUtil'

type Requirements = ReturnType<typeof extractTemplateModelRequirementDetails>
type TemplateWorkflow = Parameters<
  typeof extractTemplateModelRequirementDetails
>[0]

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isWorkflowNode(
  value: unknown
): value is NonNullable<TemplateWorkflow['nodes']>[number] {
  if (!isRecord(value)) return false
  return (
    (typeof value.id === 'string' || typeof value.id === 'number') &&
    typeof value.type === 'string'
  )
}

function isTemplateWorkflow(value: unknown): value is TemplateWorkflow {
  if (!isRecord(value)) return false
  if (
    value.nodes !== undefined &&
    (!Array.isArray(value.nodes) || !value.nodes.every(isWorkflowNode))
  )
    return false
  if (value.definitions !== undefined) {
    if (!isRecord(value.definitions)) return false
    if (
      value.definitions.subgraphs !== undefined &&
      !Array.isArray(value.definitions.subgraphs)
    )
      return false
  }
  return true
}

const IDLE_DOWNLOADS = {
  stateFor: () => ({ status: 'idle' }),
  canResume: () => false
}

const requirementsByTemplate = new Map<string, Promise<Requirements | null>>()

function requirementsFailed(
  name: string,
  reason: 'network' | 'http' | 'parse',
  cause: unknown
): null {
  reportError(cause, {
    surface: 'graph',
    errorType: 'error_loading_template_requirements',
    level: 'warning',
    sentryMode: 'once_per_page',
    tags: { reason },
    context: { template: name }
  })
  return null
}

async function fetchRequirements(name: string): Promise<Requirements | null> {
  let response: Response
  try {
    response = await fetch(api.fileURL(`/templates/${name}.json`))
  } catch (cause) {
    return requirementsFailed(name, 'network', cause)
  }
  if (!response.ok)
    return requirementsFailed(
      name,
      'http',
      new Error(`Template ${name} returned HTTP ${response.status}`)
    )
  let json: unknown
  try {
    json = await response.json()
  } catch (cause) {
    return requirementsFailed(name, 'parse', cause)
  }
  if (!isTemplateWorkflow(json))
    return requirementsFailed(
      name,
      'parse',
      new Error(`Template ${name} is not a workflow object`)
    )
  try {
    return extractTemplateModelRequirementDetails(json)
  } catch (cause) {
    return requirementsFailed(name, 'parse', cause)
  }
}

function templateRequirements(name: string): Promise<Requirements | null> {
  const existing = requirementsByTemplate.get(name)
  if (existing) return existing
  const pending = fetchRequirements(name).then((requirements) => {
    if (requirements === null) requirementsByTemplate.delete(name)
    return requirements
  })
  requirementsByTemplate.set(name, pending)
  return pending
}

async function remainingBytes(
  name: string,
  signal: AbortSignal
): Promise<number | null> {
  const requirements = await templateRequirements(name)
  if (!requirements) return null
  if (requirements.length === 0) return 0
  const availability = await useTemplateModelAvailability().resolveAvailability(
    requirements.map(({ model }) => model)
  )
  const missing = availability
    .filter(({ status }) => status === 'missing')
    .map(({ model }) => model)
  if (missing.length === 0) return 0
  const metadata = await resolveTemplateModelMetadata(missing, { signal })
  if (metadata.status === 'aborted') return null
  const setup = deriveTemplateModelSetup(requirements, availability, metadata, {
    isDownloadable: isModelDownloadable
  })
  const total = remainingModelDownloadTotal(setup.rows, IDLE_DOWNLOADS)
  return total.isComplete ? total.bytes : null
}

/** Bytes a template still needs to download, as the templates dialog counts them, kept current with the model inventory; local only, and only once the row is on screen. */
export function useRemainingDownload(
  template: () => TemplateInfo,
  { onScreen = ref(true) }: { onScreen?: Readonly<Ref<boolean>> } = {}
): Ref<number | undefined> {
  const modelStore = useModelStore()
  const bytes = ref<number>()
  let controller: AbortController | undefined
  watch(
    [() => template().name, () => modelStore.models, onScreen],
    async ([name, , visible], [previousName]) => {
      controller?.abort()
      if (name !== previousName) bytes.value = undefined
      if (!visible) return
      const { sourceModule = 'default' } = template()
      if (sourceModule !== 'default') return
      if (!isLocalDesktopHost() && !isSelfHostedBrowser()) return
      const run = new AbortController()
      controller = run
      const remaining = await remainingBytes(name, run.signal).catch(() => null)
      if (run.signal.aborted) return
      bytes.value = remaining && remaining > 0 ? remaining : undefined
    },
    { immediate: true }
  )
  onScopeDispose(() => controller?.abort())
  return bytes
}
