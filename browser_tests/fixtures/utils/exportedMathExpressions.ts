import type { ComfyPage } from '@e2e/fixtures/ComfyPage'

/** The exported workflow with its Math Expression nodes sorted by expression, and a lookup of an input's slot. */
export async function exportedMathExpressions(comfyPage: ComfyPage) {
  const { nodes, links } = await comfyPage.workflow.getExportedWorkflow()
  const math = nodes
    .filter((node) => node.type === 'ComfyMathExpression')
    .toSorted((a, b) =>
      String(a.widgets_values).localeCompare(String(b.widgets_values)),
    )
  const slot = (node: (typeof nodes)[number], name: string) =>
    node.inputs?.findIndex((input) => input.name === name)
  return { nodes, links, math, slot }
}
