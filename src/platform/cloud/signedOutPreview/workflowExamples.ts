interface WorkflowExampleSource {
  path: string
  model: string
}

const WORKFLOW_EXAMPLES: Readonly<
  Record<string, { template: string; model: string }>
> = {
  'e3f2b845-8f2c-4b5a-9caf-eac1029d3e7e': {
    template: 'video_minimax_h3_i2v',
    model: 'MiniMax H3'
  }
}

export function workflowExampleSource(
  workflowId: string | undefined
): WorkflowExampleSource | undefined {
  const example = workflowId ? WORKFLOW_EXAMPLES[workflowId] : undefined
  if (!example) return undefined
  return {
    path: `/templates/${example.template}-1.webp`,
    model: example.model
  }
}
