import { agentConversationTest } from '@e2e/fixtures/agentConversationFixture'

export const agentCanvasRetryTest = agentConversationTest.extend<{
  blockCanvasRemovals: (ids: string[]) => Promise<(id: string) => Promise<void>>
}>({
  blockCanvasRemovals: async ({ page }, use) => {
    await use(async (ids) => {
      const fault = await page.evaluateHandle((ids) => {
        const graph = window.app!.rootGraph
        const remove = graph.remove
        const blocked = new Set(ids)
        graph.remove = function (item, options) {
          if (blocked.has(String(item.id))) {
            throw new Error('Injected canvas removal failure for ' + item.id)
          }
          return remove.call(this, item, options)
        }
        return blocked
      }, ids)

      return async (id) => {
        await fault.evaluate((blocked, id) => {
          blocked.delete(id)
        }, id)
      }
    })
  },
})
