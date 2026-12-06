import { uniqBy } from 'es-toolkit'
import { z } from 'zod'

const localReferencePattern = /\[\[([^[\]\n]+)\]\]/g

const documentSchema = z.object({
  text: z.string(),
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

type PromptReferenceType = 'STRING' | 'IMAGE' | 'VIDEO' | 'AUDIO'

export function promptReferences(text: string, { mediaSyntax = false } = {}) {
  const pattern = new RegExp(
    `${localReferencePattern.source}|<(Picture|Video|Audio) [1-9]\\d*>`,
    'g'
  )
  return uniqBy(
    [...text.matchAll(pattern)].flatMap((match) => {
      if (!match[1] && !mediaSyntax) return []
      const type: PromptReferenceType = match[1]
        ? 'STRING'
        : match[2] === 'Picture'
          ? 'IMAGE'
          : match[2] === 'Video'
            ? 'VIDEO'
            : 'AUDIO'
      return [{ token: match[0], variableId: match[1], type }]
    }),
    (reference) => reference.token
  )
}

export function previewPromptSamples(
  text: string,
  variables: readonly PromptVariableSample[]
) {
  const byId = new Map(variables.map((variable) => [variable.id, variable]))
  const missing = promptReferences(text)
    .map((reference) => reference.variableId)
    .filter((id) => !byId.has(id))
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
