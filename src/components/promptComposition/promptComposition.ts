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
        value: z.string(),
        batch: z.enum(['hold', 'cycle', 'random']).optional(),
        library: z.string().min(1).optional(),
      }),
    )
    .refine(
      (variables) =>
        new Set(variables.map(({ id }) => id)).size === variables.length,
    ),
})

export type PromptCompositionDocument = z.infer<typeof documentSchema>
export type PromptVariableSample =
  PromptCompositionDocument['variables'][number]

export function parsePromptComposition(
  value: string,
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
    [...text.matchAll(localReferencePattern)].map((match) => match[1]),
  )
}

/** A saved variable shared across workflows; `name` is also its reference ID. */
export type PromptLibraryEntry = { name: string; value: string }

/** A library name keeps letters, numbers, `-` and `_`; whitespace becomes `_`. */
export function libraryName(label: string) {
  return label
    .trim()
    .replace(/\s+/g, '_')
    .replace(/[^\p{L}\p{N}_-]/gu, '')
}

/** Copies a saved variable into the document, reusing an earlier copy of the same entry. */
export function adoptLibraryEntry(
  document: PromptCompositionDocument,
  entry: PromptLibraryEntry,
) {
  const existing = document.variables.find(
    ({ library }) => library === entry.name,
  )
  if (existing) return { document, variableId: existing.id }
  const taken = new Set([
    ...document.variables.map(({ id }) => id),
    ...localVariableIds(document.text),
  ])
  let variableId = entry.name
  for (let number = 2; taken.has(variableId); number++)
    variableId = `${entry.name}_${number}`
  return {
    variableId,
    document: {
      ...document,
      variables: [
        ...document.variables,
        {
          id: variableId,
          label: entry.name,
          value: entry.value,
          library: entry.name,
        },
      ],
    },
  }
}

/** The most prompts one run may produce; the backend rejects larger batches. */
export const maxBatchPrompts = 64

export type BatchPolicy = NonNullable<PromptVariableSample['batch']>

function batchItems({ value, batch }: PromptVariableSample) {
  if (!batch) return [value]
  const lines = value.split('\n').filter(Boolean)
  return lines.length ? lines : ['']
}

function pickItem(items: string[], policy: BatchPolicy, index: number) {
  if (policy === 'cycle') return items[index % items.length]
  return items[Math.min(index, items.length - 1)]
}

export function previewPromptSamples(
  text: string,
  variables: readonly PromptVariableSample[],
  wiredInputs: readonly WiredInput[] = [],
) {
  const byId = new Map<string, PromptVariableSample>([
    ...wiredInputs.map(({ id }): [string, PromptVariableSample] => [
      id,
      { id, label: id, value: `[[${id}]]` },
    ]),
    ...variables.map((variable): [string, PromptVariableSample] => [
      variable.id,
      variable,
    ]),
  ])
  const ids = localVariableIds(text)
  const missing = ids.filter((id) => !byId.has(id))
  if (missing.length)
    return { status: 'unresolved' as const, variables: missing }
  const sources = new Map(
    [...byId.values()].map((variable) => [
      variable.id,
      { items: batchItems(variable), policy: variable.batch ?? 'hold' },
    ]),
  )
  const referenced = ids.flatMap((id) => sources.get(id) ?? [])
  const count = Math.max(
    1,
    ...referenced
      .filter(({ policy }) => policy !== 'random')
      .map(({ items }) => items.length),
  )
  if (count > maxBatchPrompts) return { status: 'tooMany' as const, count }
  return {
    status: 'ready' as const,
    texts: Array.from({ length: count }, (_, index) =>
      text.replace(localReferencePattern, (token: string, id: string) => {
        const source = sources.get(id)
        if (!source) return token
        return source.policy === 'random'
          ? token
          : pickItem(source.items, source.policy, index)
      }),
    ),
  }
}

/** A connected `wired.text_N` input, which fills `[[text_N]]` at run time, labeled by its upstream node. */
export type WiredInput = { id: string; label: string }

/** Connected `wired.text_N` inputs with their slot index, in slot order. */
export function connectedWiredInputs(
  inputs: readonly { name: string; link?: unknown }[],
) {
  return inputs.flatMap(({ name, link }, slot) =>
    link != null && name.startsWith('wired.')
      ? [{ id: name.slice('wired.'.length), slot }]
      : [],
  )
}
