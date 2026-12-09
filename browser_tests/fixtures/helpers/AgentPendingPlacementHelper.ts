import { zAgentPostMessageRequest } from '@comfyorg/ingest-types/zod'
import { expect } from '@playwright/test'
import type { Locator } from '@playwright/test'
import { z } from 'zod'

import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import type { AgentPanel } from '@e2e/fixtures/components/AgentPanel'

type MouseButton = 'left' | 'right' | 'middle'

const zDraftContent = z.object({
  nodes: z.array(
    z.object({
      type: z.string(),
      flags: z.object({ ghost: z.boolean().optional() }).optional()
    })
  )
})

/** Where the search box is opened, so where the pending node starts. */
const GHOST_AT = { x: 300, y: 300 }

/**
 * Drives a node added from the search box while it is still pending
 * (following the cursor, `data-ghost`), and asserts whether agent panel
 * gestures place it.
 */
export class AgentPendingPlacementHelper {
  public readonly pendingNode: Locator

  constructor(
    private readonly comfyPage: ComfyPage,
    private readonly agentPanel: AgentPanel
  ) {
    this.pendingNode = comfyPage.page.locator('[data-node-id][data-ghost]')
  }

  /** Adds a KSampler from the search box and returns it still pending. */
  async startPendingKSampler(): Promise<Locator> {
    const { searchBoxV2 } = this.comfyPage
    await searchBoxV2.openByDoubleClickCanvas(GHOST_AT)
    await searchBoxV2.input.fill('KSampler')
    await expect(searchBoxV2.results.first()).toContainText('KSampler')
    await searchBoxV2.input.press('Enter')
    await expect(searchBoxV2.dialog).toBeHidden()
    await expect(this.comfyPage.page.getByTestId('dialog-overlay')).toHaveCount(
      0
    )

    await expect(this.pendingNode).toBeVisible()
    await expect(this.pendingNode).toHaveAttribute('data-node-id', /.+/)
    const nodeId = await this.pendingNode.getAttribute('data-node-id')
    return this.comfyPage.vueNodes.getNodeLocator(nodeId!)
  }

  /** Presses and releases `button` over the middle of the composer. */
  async pressComposer(button: MouseButton): Promise<void> {
    const box = await this.agentPanel.composer.boundingBox()
    expect(box, 'composer has a layout box').not.toBeNull()
    const { mouse } = this.comfyPage.page
    await mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2)
    await mouse.down({ button })
    await mouse.up({ button })
  }

  /** The node is still pending: ghosted, and its x/y track the cursor. */
  async expectPending(node: Locator): Promise<void> {
    await expect(node).toHaveAttribute('data-ghost')
    const { mouse } = this.comfyPage.page
    await mouse.move(GHOST_AT.x, GHOST_AT.y)
    await this.comfyPage.nextFrame()
    const before = await this.position(node)
    const cursorDelta = { x: 120, y: 80 }
    await mouse.move(GHOST_AT.x + cursorDelta.x, GHOST_AT.y + cursorDelta.y)
    await expect
      .poll(async () => {
        const after = await this.position(node)
        return (
          Math.abs(after.x - before.x - cursorDelta.x) <= 1 &&
          Math.abs(after.y - before.y - cursorDelta.y) <= 1
        )
      })
      .toBe(true)
    await expect(node).toHaveAttribute('data-ghost')
  }

  /** The node is placed: not ghosted, and it stays put as the cursor moves. */
  async expectPlaced(node: Locator): Promise<void> {
    await expect(node).toBeVisible()
    await expect(node).not.toHaveAttribute('data-ghost')
    const placed = await this.position(node)
    await this.comfyPage.page.mouse.move(GHOST_AT.x + 200, GHOST_AT.y + 150)
    for (let frame = 0; frame < 10; frame++) {
      await this.comfyPage.nextFrame()
      expect(await this.position(node)).toEqual(placed)
    }
  }

  /** The posted message's draft holds exactly one KSampler, already placed. */
  expectDraftCarriesPlacedKSampler(postedBody: string): void {
    const posted = zAgentPostMessageRequest.parse(JSON.parse(postedBody))
    const draft = zDraftContent.parse(posted.draft?.content)
    const sent = draft.nodes.filter(({ type }) => type === 'KSampler')
    expect(sent).toHaveLength(1)
    expect(sent[0].flags?.ghost).toBeUndefined()
  }

  private async position(node: Locator): Promise<{ x: number; y: number }> {
    const box = await node.boundingBox()
    expect(box, 'node has a layout box').not.toBeNull()
    return { x: box!.x, y: box!.y }
  }
}
