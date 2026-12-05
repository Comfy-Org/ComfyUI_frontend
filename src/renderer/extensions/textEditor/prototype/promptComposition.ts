export interface PromptVariableSample {
  id: string
  label: string
  source: 'graph' | 'snapshot'
  values: string[]
  mode: 'hold' | 'cycle'
}

type PromptSamplePreview =
  | { status: 'unresolved'; variables: string[] }
  | { status: 'ready'; prompts: string[]; total: number }

export function previewPromptSamples(
  text: string,
  variables: readonly PromptVariableSample[]
): PromptSamplePreview {
  const tokenPattern = /\[\[([^[\]\n]+)\]\]/g
  const ids = [...new Set([...text.matchAll(tokenPattern)].map((m) => m[1]))]
  const byId = new Map(
    variables.map((variable) => [
      variable.id,
      {
        ...variable,
        values: variable.values.filter((value) => value.length > 0)
      }
    ])
  )
  const missing = ids.filter((id) => !byId.get(id)?.values.length)
  if (missing.length) return { status: 'unresolved', variables: missing }

  const total = Math.max(
    1,
    ...ids.map((id) => byId.get(id)?.values.length ?? 0)
  )
  const prompts = Array.from({ length: Math.min(total, 20) }, (_, row) =>
    text.replace(tokenPattern, (token: string, id: string) => {
      const variable = byId.get(id)
      if (!variable) return token
      const index =
        variable.mode === 'cycle'
          ? row % variable.values.length
          : Math.min(row, variable.values.length - 1)
      return variable.values[index]
    })
  )
  return { status: 'ready', prompts, total }
}
