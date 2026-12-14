import { uniq } from 'es-toolkit'
import { z } from 'zod'

export const localReferencePattern = /\[\[([^[\]\n]+)\]\]/g

const documentSchema = z.object({
  text: z.string(),
  referenceFormat: z.string().optional(),
  variables: z
    .array(
      z.object({
        id: z
          .string()
          .min(1)
          .refine((id) => !/[[\]\n]/.test(id)),
        label: z.string(),
        value: z.string()
      })
    )
    .refine(
      (variables) =>
        new Set(variables.map(({ id }) => id)).size === variables.length
    )
})

export type PromptCompositionDocument = z.infer<typeof documentSchema>
export type PromptVariableSample =
  PromptCompositionDocument['variables'][number]

export function parsePromptComposition(
  value: string
): PromptCompositionDocument | undefined {
  let parsed: unknown
  try {
    parsed = JSON.parse(value)
  } catch {
    return undefined
  }
  const result = documentSchema.safeParse(parsed)
  return result.success ? result.data : undefined
}

export function localVariableIds(text: string) {
  return uniq(
    [...text.matchAll(localReferencePattern)].map((match) => match[1])
  )
}

export function previewPromptSamples(
  text: string,
  variables: readonly PromptVariableSample[],
  wiredInputs: readonly WiredInput[] = []
) {
  const byId = new Map([
    ...wiredInputs.map(({ id }): [string, PromptVariableSample] => [
      id,
      { id, label: id, value: `[[${id}]]` }
    ]),
    ...variables.map((variable): [string, PromptVariableSample] => [
      variable.id,
      variable
    ])
  ])
  const missing = localVariableIds(text).filter((id) => !byId.has(id))
  if (missing.length)
    return { status: 'unresolved' as const, variables: missing }
  return {
    status: 'ready' as const,
    text: text.replace(
      localReferencePattern,
      (token: string, id: string) => byId.get(id)?.value ?? token
    )
  }
}

/** A connected `wired.text_N` input, which fills `[[text_N]]` at run time, labeled by its upstream node. */
export type WiredInput = { id: string; label: string }

/** Connected `wired.text_N` inputs with their slot index, in slot order. */
export function connectedWiredInputs(
  inputs: readonly { name: string; link?: unknown }[]
) {
  return inputs.flatMap(({ name, link }, slot) =>
    link != null && name.startsWith('wired.')
      ? [{ id: name.slice('wired.'.length), slot }]
      : []
  )
}
