import type { CatalogTemplate } from '@comfyorg/ingest-types'
import { zUploadImageResponse } from '@comfyorg/ingest-types/zod'
import { z } from 'zod'

import {
  combineAbortSignals,
  createTimeoutSignal,
  throwIfAborted,
} from '@comfyorg/api-client/abortSignal'
import type {
  ComfyNode,
  ComfyWorkflowJSON,
} from '@comfyorg/graph-model/workflowSchema'
import { isWidgetValue } from '@comfyorg/graph-model/widgets'
import type { TWidgetValue } from '@comfyorg/graph-model/widgets'
import { catalogMediaUrl } from '@/platform/workflow/templates/utils/catalogMediaUrl'
import { api } from '@/scripts/api'

import { zTemplateInput } from '@comfyorg/api-client/templateSchema'

const INPUT_BASE =
  'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/'
const INPUT_WIDGETS: Readonly<Record<string, string>> = {
  LoadImage: 'image',
  LoadImageMask: 'image',
  LoadVideo: 'file',
  LoadAudio: 'audio',
}
const zWidgetValue = z.custom<TWidgetValue>(isWidgetValue)
const zValues = z.union([
  z.array(zWidgetValue),
  z.record(z.string(), zWidgetValue),
])
const zNamedValues = z.record(z.string(), zWidgetValue)

type InputUrls = Readonly<CatalogTemplate['inputUrls']>

type PreparationResult = {
  workflow: ComfyWorkflowJSON
  uploadedCount: number
  errors: unknown[]
}

function getInputBinding(node: ComfyNode, restoreNamed: boolean) {
  const widget = INPUT_WIDGETS[node.type]
  if (!widget) return
  const values = zValues.parse(node.widgets_values ?? [])
  const named = zNamedValues.optional().parse(node.widgets_values_named)
  const file =
    restoreNamed && named
      ? named[widget]
      : Array.isArray(values)
        ? values[0]
        : values[widget]
  if (typeof file !== 'string') return
  return { node, widget, file, values, named }
}

function isSampleFilename(file: string): boolean {
  return file === file.trim() && !file.includes('..') && !/[\\/:%?#]/.test(file)
}

function sampleDownloadUrl(
  file: string,
  sourceRevision: string | undefined,
  inputUrls: InputUrls | undefined,
): string | undefined {
  const catalogUrl = catalogMediaUrl(inputUrls?.[file])
  if (catalogUrl) return catalogUrl
  if (sourceRevision)
    return `${INPUT_BASE}${sourceRevision}/input/${encodeURIComponent(file)}`
}

async function uploadTemplateInput(
  file: string,
  url: string,
  signal: AbortSignal,
): Promise<{ ok: true; path: string } | { ok: false; error: Error }> {
  const requestSignal = combineAbortSignals([
    signal,
    createTimeoutSignal(120_000),
  ])
  let operation = 'download'
  function failure(cause: unknown): { ok: false; error: Error } {
    return {
      ok: false,
      error: new Error(
        `Template sample ${operation} failed: ${file} (${url})`,
        { cause },
      ),
    }
  }

  try {
    const response = await fetch(url, { signal: requestSignal })
    if (!response.ok) return failure(new Error(`HTTP ${response.status}`))
    const bytes = await response.arrayBuffer()
    throwIfAborted(requestSignal)
    const body = new FormData()
    body.append('image', new File([bytes], file))
    body.append('type', 'input')
    operation = 'upload'
    const uploaded = await api.fetchApi('/upload/image', {
      method: 'POST',
      body,
      signal: requestSignal,
    })
    if (!uploaded.ok) return failure(new Error(`HTTP ${uploaded.status}`))
    const result = zUploadImageResponse.parse(await uploaded.json())
    if (!result.name)
      return failure(new Error('No saved filename in upload response'))
    return {
      ok: true,
      path: result.subfolder
        ? `${result.subfolder}/${result.name}`
        : result.name,
    }
  } catch (cause) {
    throwIfAborted(signal)
    return failure(cause)
  }
}

function getDeclaredInputFiles(
  inputs: unknown,
  bindings: NonNullable<ReturnType<typeof getInputBinding>>[],
  inputUrls: InputUrls | undefined,
) {
  const files = new Map<string, string>()
  const errors: unknown[] = []
  const entries = z.array(z.unknown()).safeParse(inputs)
  if (!entries.success) {
    errors.push(entries.error)
    return { files, errors }
  }
  for (const entry of entries.data) {
    const parsed = zTemplateInput.safeParse(entry)
    if (!parsed.success) {
      errors.push(parsed.error)
      continue
    }
    const input = parsed.data
    const url = sampleDownloadUrl(input.file, input.sourceRevision, inputUrls)
    if (!url) continue
    if (
      !bindings.some(
        ({ node, file }) =>
          node.id === input.nodeId &&
          node.type === input.nodeType &&
          file === input.file,
      )
    )
      continue
    if (!isSampleFilename(input.file)) {
      errors.push(
        new Error(`Unsupported template input filename: ${input.file}`),
      )
      continue
    }
    files.set(input.file, url)
  }
  return { files, errors }
}

export function getTemplateInputPlan(
  workflow: ComfyWorkflowJSON,
  inputs: unknown,
  { restoreNamed, inputUrls }: { restoreNamed: boolean; inputUrls?: InputUrls },
) {
  const errors: unknown[] = []
  const bindings = workflow.nodes.flatMap((node) => {
    try {
      const binding = getInputBinding(node, restoreNamed)
      return binding ? [binding] : []
    } catch (error) {
      errors.push(error)
      return []
    }
  })
  const { files, errors: declarationErrors } = getDeclaredInputFiles(
    inputs,
    bindings,
    inputUrls,
  )
  errors.push(...declarationErrors)
  return { bindings, files, errors }
}

export async function prepareTemplateInputs(
  workflow: ComfyWorkflowJSON,
  inputs: unknown,
  signal: AbortSignal,
  {
    restoreNamed,
    onStart,
    inputUrls,
  }: { restoreNamed: boolean; onStart?: () => void; inputUrls?: InputUrls },
): Promise<PreparationResult> {
  const prepared = structuredClone(workflow)
  const { bindings, files, errors } = getTemplateInputPlan(prepared, inputs, {
    restoreNamed,
    inputUrls,
  })
  throwIfAborted(signal)
  if (!files.size) return { workflow, uploadedCount: 0, errors }
  onStart?.()
  let uploadedCount = 0
  for (const [file, url] of files) {
    throwIfAborted(signal)
    try {
      const uploaded = await uploadTemplateInput(file, url, signal)
      throwIfAborted(signal)
      if (!uploaded.ok) {
        errors.push(uploaded.error)
        continue
      }
      const path = uploaded.path
      for (const { node, widget, values, named } of bindings.filter(
        (binding) => binding.file === file,
      )) {
        node.widgets_values = Array.isArray(values)
          ? [path, ...values.slice(1)]
          : { ...values, [widget]: path }
        if (named) node.widgets_values_named = { ...named, [widget]: path }
      }
      uploadedCount++
    } catch (error) {
      throwIfAborted(signal)
      errors.push(error)
    }
  }
  return {
    workflow: uploadedCount > 0 ? prepared : workflow,
    uploadedCount,
    errors,
  }
}
