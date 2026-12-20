import { z } from 'zod'

import type { PromptResponse } from '@comfyorg/api-client/types'
import type { ComfyApiWorkflow } from '@comfyorg/graph-model/workflowSchema'
import { zComfyApiWorkflow } from '@comfyorg/graph-model/workflowSchema'

import { comfyPageFixture } from '@e2e/fixtures/ComfyPage'

const promptRequest = z.object({ prompt: zComfyApiWorkflow })

export const test = comfyPageFixture.extend<{
  legacySetGet: void
  runAndCapturePrompt: () => Promise<ComfyApiWorkflow>
}>({
  legacySetGet: [
    async ({ comfyPage }, use) => {
      await comfyPage.page.evaluate(() => {
        const { LGraphNode: BaseNode, LiteGraph: registry } = window
        if (!BaseNode || !registry) throw new Error('LiteGraph is not ready')

        const registerPair = (set: string, get: string, auxId: string) => {
          class LegacyNamedNode extends BaseNode {
            override serialize_widgets = true
            override isVirtualNode = true
            constructor(title: string) {
              super(title)
              this.properties = { aux_id: auxId }
              this.addWidget('text', 'Constant', '', () => {})
              this.addOutput('*', '*')
            }
          }

          class LegacySetter extends LegacyNamedNode {
            constructor(title: string) {
              super(title)
              this.addInput('*', '*')
            }
          }

          class LegacyGetter extends LegacyNamedNode {
            private settersInScope() {
              const graph = this.graph
              if (!graph) return []
              const root = graph.rootGraph
              const graphs = [root, ...root.subgraphs.values()]
              const visited = new Set<typeof graph>()
              for (let current = graph; !visited.has(current);) {
                visited.add(current)
                if (current === root || get !== 'GetNode') break
                current =
                  graphs.find((candidate) =>
                    candidate.nodes.some(
                      (node) =>
                        node.isSubgraphNode() && node.subgraph === current,
                    ),
                  ) ?? root
              }
              return [...visited].flatMap((scope) =>
                scope.nodes.filter(
                  (node) =>
                    node.type === set &&
                    node.widgets?.[0]?.value === this.widgets?.[0]?.value,
                ),
              )
            }

            override getInputLink(slot: number) {
              const setter = this.settersInScope().at(0)
              return setter && setter.graph === this.graph
                ? setter.getInputLink(slot)
                : null
            }

            override resolveVirtualOutput(slot: number) {
              const setters = this.settersInScope()
              const setter = setters.at(0)
              if (!setter || setters.length > 1 || setter.graph === this.graph)
                return
              const link = setter.getInputLink(slot)
              const node = link && setter.graph?.getNodeById(link.origin_id)
              if (link && node) return { node, slot: link.origin_slot }
            }
          }

          registry.registerNodeType(set, LegacySetter)
          registry.registerNodeType(get, LegacyGetter)
        }

        registerPair('SetNode', 'GetNode', 'kijai/ComfyUI-KJNodes')
        registerPair('easy setNode', 'easy getNode', 'yolain/ComfyUI-Easy-Use')
      })
      await use()
    },
    { auto: true },
  ],

  runAndCapturePrompt: async ({ comfyPage }, use) => {
    const { page, runButton } = comfyPage
    let number = 0
    await page.route('**/api/prompt', (route) => {
      if (route.request().method() !== 'POST') return route.fallback()
      const response: PromptResponse = {
        prompt_id: `captured-prompt-${++number}`,
        number,
        node_errors: {},
      }
      return route.fulfill({ json: response })
    })
    await use(async () => {
      const queued = page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname === '/api/prompt' &&
          response.request().method() === 'POST',
      )
      await runButton.click()
      return promptRequest.parse((await queued).request().postDataJSON()).prompt
    })
  },
})
