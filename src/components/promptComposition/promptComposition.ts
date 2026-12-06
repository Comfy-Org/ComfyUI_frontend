import { z } from 'zod'

export interface PromptVariableSample {
  id: string
  label: string
  value: string
}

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
  const pattern = /\[\[([^[\]\n]+)\]\]|<(Picture|Video|Audio) [1-9]\d*>/g
  return [...text.matchAll(pattern)]
    .flatMap((match) => {
      if (!match[1] && !mediaSyntax) return []
      const type: PromptReferenceType = match[1]
        ? 'STRING'
        : match[2] === 'Picture'
          ? 'IMAGE'
          : match[2] === 'Video'
            ? 'VIDEO'
            : 'AUDIO'
      return [{ token: match[0], variableId: match[1], type }]
    })
    .filter(
      (reference, index, all) =>
        all.findIndex((other) => other.token === reference.token) === index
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
      /\[\[([^[\]\n]+)\]\]/g,
      (token: string, id: string) => byId.get(id)?.value ?? token
    )
  }
}
