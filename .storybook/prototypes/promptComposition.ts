export interface PromptVariableSample {
  id: string
  label: string
  value: string
}

type PromptReferenceType = 'STRING' | 'IMAGE' | 'VIDEO' | 'AUDIO'

export function promptReferences(text: string, mediaSyntax: boolean) {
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
  const missing = promptReferences(text, false)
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
