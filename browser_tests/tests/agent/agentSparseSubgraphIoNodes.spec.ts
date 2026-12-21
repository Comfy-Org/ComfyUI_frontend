import { agentConversationTest as test } from '@e2e/fixtures/agentConversationFixture'
import {
  NESTED_OUTER_ID,
  agentNestedSubgraphDefinition,
} from '@e2e/fixtures/data/agent/agentHumanAddBlueprints'
import { TestIds } from '@e2e/fixtures/selectors'
import { expect } from '@playwright/test'
import { omit } from 'es-toolkit'

const CASE = 'agent-rec-text-only-answer'

const OMISSIONS = [
  ['inputNode'],
  ['outputNode'],
  ['inputNode', 'outputNode'],
] as const

test.describe(
  'Subgraph definitions the Agent writes without IO nodes',
  { tag: ['@cloud', '@agent', '@canvas', '@node', '@subgraph', '@vue-nodes'] },
  () => {
    test.use({ conversationCase: CASE, humanOpsHost: 'apply' })

    for (const omitted of OMISSIONS) {
      test(`registers a definition written without ${omitted.join(' and ')}`, async ({
        agentConversation,
        comfyPage,
        page,
      }) => {
        test.setTimeout(90_000)

        await test.step('replay the recorded turn', () =>
          agentConversation.runTurns())

        await test.step('the host seeds the definition without its IO nodes', () =>
          agentConversation.pushNestedDefinition(
            omit(agentNestedSubgraphDefinition(), [...omitted]),
          ))

        await test.step('the definition registers with IO nodes beside its interior', async () => {
          await expect
            .poll(
              () =>
                page.evaluate((outerId) => {
                  const subgraph = window.app!.graph.subgraphs.get(outerId)
                  if (!subgraph) return null
                  const [inputX, , inputWidth] = subgraph.inputNode.boundingRect
                  const [outputX, , outputWidth] =
                    subgraph.outputNode.boundingRect
                  return {
                    interiors: subgraph.nodes.length,
                    ioVisible: inputWidth > 0 && outputWidth > 0,
                    inputLeftOfOutput: inputX < outputX,
                  }
                }, NESTED_OUTER_ID),
              { timeout: 15_000 },
            )
            .toEqual({
              interiors: 1,
              ioVisible: true,
              inputLeftOfOutput: true,
            })
        })

        await test.step('an instance renders and opens onto both IO panels', async () => {
          const nodeId = await agentConversation.addNodeOfType(
            NESTED_OUTER_ID,
            [300, 300],
          )
          await comfyPage.nextFrame()
          const renderedNode = agentConversation.vueNodes.getNodeLocator(nodeId)
          await expect(renderedNode).toBeVisible()
          await expect(renderedNode.getByTestId('node-title')).toHaveText(
            'nested definition',
          )

          await agentConversation.vueNodes.enterSubgraph(nodeId)
          await expect(
            page.getByTestId(TestIds.subgraphIo.inputPanel),
          ).toBeVisible()
          await expect(
            page.getByTestId(TestIds.subgraphIo.outputPanel),
          ).toBeVisible()
        })

        await test.step('inside, the IO nodes sit clear of the interior node', async () => {
          await comfyPage.nextFrame()
          await expect
            .poll(() =>
              page.evaluate(() => {
                const graph = window.app!.canvas.graph
                if (!graph || !('inputNode' in graph)) return null
                const [interior] = graph.nodes
                const [ix, , iw] = interior.boundingRect
                const [inX, , inW, inH] = graph.inputNode.boundingRect
                const [outX, , outW, outH] = graph.outputNode.boundingRect
                return {
                  inputClear: inW > 0 && inH > 0 && inX + inW <= ix,
                  outputClear: outW > 0 && outH > 0 && outX >= ix + iw,
                }
              }),
            )
            .toEqual({ inputClear: true, outputClear: true })
        })
      })
    }
  },
)
