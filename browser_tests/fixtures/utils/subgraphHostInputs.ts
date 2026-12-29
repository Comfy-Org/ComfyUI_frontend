import type { Page } from '@playwright/test'

export function removeSubgraphInput(
  page: Page,
  hostId: number,
  inputName: string,
): Promise<void> {
  return page.evaluate(
    ([hostId, inputName]) => {
      const host = window.app!.graph.nodes.find(
        ({ id }) => String(id) === String(hostId),
      )
      if (!host?.isSubgraphNode()) throw new Error(`no subgraph host ${hostId}`)
      const input = host.subgraph.inputs.find(({ name }) => name === inputName)
      if (!input) throw new Error(`subgraph has no ${inputName} input`)
      host.subgraph.removeInput(input)
    },
    [hostId, inputName] as const,
  )
}

export function subgraphHostWidgets(
  page: Page,
  hostId: number,
): Promise<[string, unknown][]> {
  return page.evaluate(
    (hostId) =>
      (
        window.app!.graph.nodes.find(({ id }) => String(id) === String(hostId))
          ?.widgets ?? []
      ).map((widget): [string, unknown] => [widget.name, widget.value]),
    hostId,
  )
}
