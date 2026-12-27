import type { agentSubgraphPositionalSaversWorkflow } from '@e2e/fixtures/data/agent/agentSubgraphFollower'
import { AGENT_SUBGRAPH_SAVER_PREFIXES } from '@e2e/fixtures/data/agent/agentSubgraphFollower'
import type { Page } from '@playwright/test'
import { expect } from '@playwright/test'

type SaverDefinition = ReturnType<
  typeof agentSubgraphPositionalSaversWorkflow
>['definitions']['subgraphs'][number]

export const PREVIEW_WIDGET = '$$canvas-image-preview'

/** Whose output each saver's mounted preview shows, by position, then prefix. */
export function previewContent(
  page: Page,
): Promise<{ prefix: unknown; previewOf: string | null }[]> {
  return page.evaluate(() => {
    const graph = window.app!.canvas.graph!
    return graph.nodes
      .filter((n) => n.type === 'AgentLatentSaver')
      .map((n) => ({
        y: n.pos[1],
        prefix: n.widgets?.find((w) => w.name === 'filename_prefix')?.value,
        previewOf: n.imgs?.[0]?.dataset.previewOf ?? null,
      }))
      .sort(
        (a, b) => a.y - b.y || String(a.prefix).localeCompare(String(b.prefix)),
      )
      .map(({ prefix, previewOf }) => ({ prefix, previewOf }))
  })
}

/**
 * Shows an image preview of its own output on each interior saver with one of
 * `prefixes`, through the app's own draw-time preview path, then moves that
 * display-only widget ahead of the saved `filename_prefix`, before the
 * document arrives.
 */
export async function mountPreviewsAhead(
  page: Page,
  prefixes: readonly unknown[] = AGENT_SUBGRAPH_SAVER_PREFIXES,
): Promise<void> {
  const mounted = await page.evaluate(
    async ({ name, prefixes }) => {
      const subgraph = [...window.app!.rootGraph.subgraphs.values()][0]
      const nodes = subgraph.nodes.filter(
        (n) =>
          n.type === 'AgentLatentSaver' &&
          prefixes.includes(
            n.widgets?.find((w) => w.name === 'filename_prefix')?.value,
          ),
      )
      for (const node of nodes) {
        const prefix = String(
          node.widgets?.find((w) => w.name === 'filename_prefix')?.value,
        )
        const canvas = document.createElement('canvas')
        canvas.width = canvas.height = 1
        const context = canvas.getContext('2d')!
        context.fillStyle = prefix === prefixes[0] ? '#f00' : '#00f'
        context.fillRect(0, 0, 1, 1)
        const image = new Image()
        image.src = canvas.toDataURL()
        image.dataset.previewOf = prefix
        await image.decode()
        node.imgs = [image]
        node.onDrawBackground?.(
          document.createElement('canvas').getContext('2d')!,
        )
        const widgets = node.widgets ?? []
        const at = widgets.findIndex((w) => w.name === name)
        if (at > 0) widgets.unshift(...widgets.splice(at, 1))
      }
      return nodes.filter(
        (n) =>
          n.widgets?.[0]?.name === name && n.widgets[0].serialize === false,
      ).length
    },
    { name: PREVIEW_WIDGET, prefixes },
  )
  expect(mounted, 'savers showing a preview ahead of the saved control').toBe(
    prefixes.length,
  )
}

/**
 * Removes interior `id` and its links from a saved definition, as a deletion
 * and autosave would, and returns the removed link ids.
 */
export function removeSavedInterior(
  definition: SaverDefinition,
  id: number,
): number[] {
  const removed = definition.links
    .filter((l) => l.origin_id === id || l.target_id === id)
    .map((l) => l.id)
  definition.links = definition.links.filter((l) => !removed.includes(l.id))
  definition.nodes = definition.nodes.filter((n) => n.id !== id)
  for (const input of definition.inputs)
    input.linkIds = input.linkIds.filter((link) => !removed.includes(link))
  return removed
}
