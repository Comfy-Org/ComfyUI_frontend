import subgraphWorkflow from '@e2e/assets/subgraphs/agent-subgraph-with-two-promoted-widgets.json' with { type: 'json' }
import {
  agentTest,
  bootAgentApp,
  mockAgentTurnApi,
  mockWorkflowPersistence,
} from '@e2e/fixtures/agentPanelFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import {
  AGENT_INNER_HOST_ID,
  AGENT_NESTED_SUBGRAPH_ID,
  AGENT_SUBGRAPH_DRIFT_WORKFLOW_ID,
  AGENT_SUBGRAPH_CLIP_SOURCE_ID,
  AGENT_SUBGRAPH_EDITED_SEED,
  AGENT_SUBGRAPH_HOST_ID,
  AGENT_SUBGRAPH_INITIAL_SEED,
  AGENT_SUBGRAPH_INITIAL_TEXT,
  AGENT_SUBGRAPH_INTERIOR_EDITED_STEPS,
  AGENT_SUBGRAPH_INTERIOR_EDITED_TEXT,
  AGENT_SUBGRAPH_INTERIOR_INITIAL_STEPS,
  AGENT_SUBGRAPH_LINK_ID,
  AGENT_SUBGRAPH_REUSED_HOST_ID,
  AGENT_SUBGRAPH_WORKFLOW_ID,
  AGENT_SUBGRAPH_DOC_ONLY_SEED,
  AGENT_SUBGRAPH_DOC_ONLY_TEXT,
  agentOutOfOrderSubgraphFrames,
  agentSubgraphDocOnlyInputFrames,
  agentSubgraphNodeDefs,
  agentSubgraphFrames,
  agentSubgraphHideFrames,
  agentSubgraphInteriorFrames,
  agentSubgraphReuseFrames,
  agentSubgraphWidgetDriftFrames,
} from '@e2e/fixtures/data/agent/agentSubgraphFollower'
import { loadSeedIntoActiveTab } from '@e2e/fixtures/utils/seedActiveTab'
import { nextFrame } from '@e2e/fixtures/utils/timing'
import { VueNodeHelpers } from '@e2e/fixtures/VueNodeHelpers'
import { webSocketFixture } from '@e2e/fixtures/ws'
import { pushHostFrames } from '@e2e/tests/agent/agentPanelMocks'
import { expect, mergeTests } from '@playwright/test'

const test = mergeTests(agentTest, webSocketFixture)

test.describe(
  'Agent subgraph follower',
  {
    tag: ['@cloud', '@agent', '@canvas', '@node', '@widget', '@subgraph'],
  },
  () => {
    test.use({ connectWebSocketToServer: false })

    test('materializes a linked host with nested definitions and applies a promoted widget edit', async ({
      page,
      getAgentSocket,
    }) => {
      await test.step('open the agent-enabled workflow', async () => {
        await page.setViewportSize({ width: 1920, height: 1280 })
        await bootAgentApp(page, true, {
          onboardingCompleted: true,
          settings: { 'Comfy.VueNodes.Enabled': true },
          objectInfo: agentSubgraphNodeDefs,
          beforeNavigate: async (page) => {
            await mockAgentTurnApi(page, {
              message_id: '3818ba00-d772-4a3f-98c1-9312725b577d',
              thread_id: 'd4c016c4-3b8c-44cf-97de-1ae27e43e718',
              workflow_id: AGENT_SUBGRAPH_WORKFLOW_ID,
            })
            await mockWorkflowPersistence(page, AGENT_SUBGRAPH_WORKFLOW_ID)
          },
        })
      })

      const outboundFrames: string[] = []

      const socket = await test.step('open the agent panel', async () => {
        await loadSeedIntoActiveTab(page, subgraphWorkflow)
        const agentPanel = new AgentPanel(page)
        await agentPanel.open()
        const opened = await getAgentSocket()
        opened.onMessage((message) => outboundFrames.push(String(message)))
        return opened
      })

      await test.step('select the workflow and send an agent turn', async () => {
        const agentPanel = new AgentPanel(page)
        const composer = agentPanel.composer
        await composer.fill('Build the subgraph')
        await agentPanel.root.getByRole('button', { name: 'Send' }).click()
      })

      await test.step('subscribe the follower to the workflow document', async () => {
        await expect
          .poll(() => outboundFrames, { timeout: 15_000 })
          .toContainEqual(
            expect.stringMatching(
              new RegExp(
                `doc_subscribe.*${AGENT_SUBGRAPH_WORKFLOW_ID}|${AGENT_SUBGRAPH_WORKFLOW_ID}.*doc_subscribe`,
              ),
            ),
          )
      })

      const frames = agentSubgraphFrames()

      await test.step('materialize the linked host and nested definitions', async () => {
        for (const frame of frames.initial) socket.send(JSON.stringify(frame))

        await expect
          .poll(() =>
            page.evaluate(
              ({ hostId, linkId, nestedId }) => {
                const graph = window.app!.graph
                const host = graph.nodes.find(
                  ({ id }) => String(id) === String(hostId),
                )
                const source = graph.nodes.find(({ id }) => String(id) === '20')
                const link = [...graph.links.values()].find(
                  ({ id }) => Number(id) === linkId,
                )
                return {
                  hostType: host?.type,
                  definitionRegistered:
                    typeof host?.type === 'string' &&
                    graph.subgraphs.has(host.type),
                  nestedDefinitionRegistered: graph.subgraphs.has(nestedId),
                  inputs: host?.inputs.map(({ name, link }) => ({
                    name,
                    link,
                  })),
                  widgets: host?.widgets?.map(({ name, value }) => ({
                    name,
                    value,
                  })),
                  link: link
                    ? {
                        originId: String(link.origin_id),
                        targetId: String(link.target_id),
                      }
                    : null,
                  sourceLinks: source?.outputs[0]?.links,
                }
              },
              {
                hostId: AGENT_SUBGRAPH_HOST_ID,
                linkId: AGENT_SUBGRAPH_LINK_ID,
                nestedId: AGENT_NESTED_SUBGRAPH_ID,
              },
            ),
          )
          .toEqual({
            hostType: '422723e8-4bf6-438c-823f-881ca81acead',
            definitionRegistered: true,
            nestedDefinitionRegistered: true,
            inputs: [
              { name: 'clip', link: AGENT_SUBGRAPH_LINK_ID },
              { name: 'model', link: null },
              { name: 'positive', link: null },
              { name: 'negative', link: null },
              { name: 'latent_image', link: null },
              { name: 'text', link: null },
              { name: 'seed', link: null },
            ],
            widgets: [
              { name: 'text', value: AGENT_SUBGRAPH_INITIAL_TEXT },
              { name: 'seed', value: AGENT_SUBGRAPH_INITIAL_SEED },
            ],
            link: {
              originId: '20',
              targetId: String(AGENT_SUBGRAPH_HOST_ID),
            },
            sourceLinks: [AGENT_SUBGRAPH_LINK_ID],
          })
      })

      await test.step('route the promoted seed edit without changing text', async () => {
        const outboundBeforeRemoteEdit = outboundFrames.length
        await page.evaluate((hostId) => {
          const app = window.app
          if (!app) throw new Error('Comfy app was not initialized')
          const host = app.graph.nodes.find(
            ({ id }) => String(id) === String(hostId),
          )
          const seed = host?.widgets?.find(({ name }) => name === 'seed')
          if (!seed)
            throw new Error('Promoted seed widget was not materialized')
          const callback = seed.callback
          seed.callback = function (...args) {
            localStorage.setItem(
              'agent-subgraph-follower-seed-callback',
              String(args[0]),
            )
            return callback?.apply(this, args)
          }
        }, AGENT_SUBGRAPH_HOST_ID)
        socket.send(JSON.stringify(frames.followUp))

        await expect
          .poll(() =>
            page.evaluate((hostId) => {
              const widgets = window.app!.graph.nodes.find(
                ({ id }) => String(id) === String(hostId),
              )?.widgets
              return widgets?.map(({ name, value }) => ({ name, value }))
            }, AGENT_SUBGRAPH_HOST_ID),
          )
          .toEqual([
            { name: 'text', value: AGENT_SUBGRAPH_INITIAL_TEXT },
            { name: 'seed', value: AGENT_SUBGRAPH_EDITED_SEED },
          ])
        await page
          .getByRole('button', { name: 'Fit View (.)', exact: true })
          .click()
        const node = new VueNodeHelpers(page).getNodeLocator(
          String(AGENT_SUBGRAPH_HOST_ID),
        )
        await expect(node.getByRole('textbox')).toHaveValue(
          AGENT_SUBGRAPH_INITIAL_TEXT,
        )
        await expect(
          node.getByRole('spinbutton', { name: 'seed', exact: true }),
        ).toHaveValue(String(AGENT_SUBGRAPH_EDITED_SEED))
        await expect
          .poll(() =>
            page.evaluate(() =>
              localStorage.getItem('agent-subgraph-follower-seed-callback'),
            ),
          )
          .toBe(String(AGENT_SUBGRAPH_EDITED_SEED))
        const quietWindowStartedAt = Date.now()
        await expect(async () => {
          expect(
            outboundFrames
              .slice(outboundBeforeRemoteEdit)
              .some((frame) => frame.includes('doc_ops')),
          ).toBe(false)
          expect(Date.now() - quietWindowStartedAt).toBeGreaterThanOrEqual(500)
        }).toPass({ timeout: 1_000, intervals: [50, 100, 150, 200] })
        await page.screenshot({
          path: test.info().outputPath('subgraph-edited.png'),
        })
      })

      await test.step('edit the promoted text without changing the seed', async () => {
        const editedText = 'a painting of a lighthouse'
        const node = new VueNodeHelpers(page).getNodeLocator(
          String(AGENT_SUBGRAPH_HOST_ID),
        )
        const textbox = node.getByRole('textbox')
        await expect(textbox).toBeEditable()
        await textbox.fill(editedText)
        await textbox.blur()

        await expect
          .poll(() =>
            page.evaluate((hostId) => {
              const widgets = window.app!.graph.nodes.find(
                ({ id }) => String(id) === String(hostId),
              )?.widgets
              return widgets?.map(({ name, value }) => ({ name, value }))
            }, AGENT_SUBGRAPH_HOST_ID),
          )
          .toEqual([
            { name: 'text', value: editedText },
            { name: 'seed', value: AGENT_SUBGRAPH_EDITED_SEED },
          ])
        await expect(textbox).toHaveValue(editedText)
        await page.screenshot({
          path: test.info().outputPath('subgraph-text-edited.png'),
        })
      })
    })

    test.describe('subgraph definition reuse', { tag: '@vue-nodes' }, () => {
      test.beforeEach(async ({ page }) => {
        await page.setViewportSize({ width: 1920, height: 1280 })
        await bootAgentApp(page, true, {
          onboardingCompleted: true,
          objectInfo: agentSubgraphNodeDefs,
          beforeNavigate: async (page) => {
            await mockAgentTurnApi(page, {
              message_id: '824a0b17-5bdc-4410-83d0-e630a2639a12',
              thread_id: 'fe42337e-7510-45ce-be47-cddc1944eb82',
              workflow_id: AGENT_SUBGRAPH_WORKFLOW_ID,
            })
            await mockWorkflowPersistence(page, AGENT_SUBGRAPH_WORKFLOW_ID)
          },
        })
      })

      test('hides and shows a promoted input when the document carries Hide', async ({
        page,
        getAgentSocket,
      }) => {
        const outboundFrames: string[] = []
        const frames = agentSubgraphHideFrames()
        const host = new VueNodeHelpers(page).getNodeLocator(
          String(AGENT_SUBGRAPH_HOST_ID),
        )
        const seed = host.getByRole('spinbutton', { name: 'seed', exact: true })

        const socket =
          await test.step('subscribe and render the host', async () => {
            await loadSeedIntoActiveTab(page, subgraphWorkflow)
            const agentPanel = new AgentPanel(page)
            await agentPanel.open()
            const subscribed = await getAgentSocket()
            subscribed.onMessage((message) =>
              outboundFrames.push(String(message)),
            )
            await agentPanel.composer.fill('Hide the seed on this module')
            await agentPanel.root.getByRole('button', { name: 'Send' }).click()
            await expect
              .poll(() => outboundFrames, { timeout: 15_000 })
              .toContainEqual(
                expect.stringMatching(
                  new RegExp(
                    `doc_subscribe.*${AGENT_SUBGRAPH_WORKFLOW_ID}|${AGENT_SUBGRAPH_WORKFLOW_ID}.*doc_subscribe`,
                  ),
                ),
              )
            pushHostFrames(subscribed, frames.initial)
            await expect(host).toBeAttached()
            await page
              .getByRole('button', { name: 'Fit View (.)', exact: true })
              .click()
            await expect(seed).toBeVisible()
            return subscribed
          })

        await test.step('hide the input from the document', async () => {
          pushHostFrames(socket, [frames.hide])
          await expect(seed).toBeHidden()
          await expect(host.getByRole('textbox')).toBeVisible()
        })

        await test.step('show it when the document drops Hide', async () => {
          pushHostFrames(socket, [frames.show])
          await expect(seed).toBeVisible()
        })
      })

      test('creates an independent second instance', async ({
        page,
        getAgentSocket,
      }) => {
        const outboundFrames: string[] = []
        await loadSeedIntoActiveTab(page, subgraphWorkflow)
        const agentPanel = new AgentPanel(page)
        await agentPanel.open()
        const socket = await getAgentSocket()
        socket.onMessage((message) => outboundFrames.push(String(message)))
        await agentPanel.composer.fill('Create a second copy of this module')
        await agentPanel.root.getByRole('button', { name: 'Send' }).click()

        await expect
          .poll(() => outboundFrames, { timeout: 15_000 })
          .toContainEqual(
            expect.stringMatching(
              new RegExp(
                `doc_subscribe.*${AGENT_SUBGRAPH_WORKFLOW_ID}|${AGENT_SUBGRAPH_WORKFLOW_ID}.*doc_subscribe`,
              ),
            ),
          )

        const frames = agentSubgraphReuseFrames()
        pushHostFrames(socket, [...frames.initial, frames.reuse])

        const nodes = new VueNodeHelpers(page)
        const original = nodes.getNodeLocator(String(AGENT_SUBGRAPH_HOST_ID))
        const reused = nodes.getNodeLocator(
          String(AGENT_SUBGRAPH_REUSED_HOST_ID),
        )
        await expect(reused).toBeAttached()

        await page
          .getByRole('button', { name: 'Fit View (.)', exact: true })
          .click()
        await expect(original).toBeVisible()
        await expect(reused).toBeVisible()
        await expect(original.getByRole('textbox')).toHaveValue(
          AGENT_SUBGRAPH_INITIAL_TEXT,
        )
        await expect(reused.getByRole('textbox')).toHaveValue(
          AGENT_SUBGRAPH_INITIAL_TEXT,
        )
        await expect(
          reused.getByRole('spinbutton', { name: 'seed', exact: true }),
        ).toHaveValue(String(AGENT_SUBGRAPH_INITIAL_SEED))

        const secondInstanceText = 'a photo of a lighthouse'
        await reused.getByRole('textbox').fill(secondInstanceText)
        await reused.getByRole('textbox').blur()
        await expect(reused.getByRole('textbox')).toHaveValue(
          secondInstanceText,
        )
        await expect(original.getByRole('textbox')).toHaveValue(
          AGENT_SUBGRAPH_INITIAL_TEXT,
        )
        await expect
          .poll(() =>
            page.evaluate(
              ([originalId, reusedId]) => {
                const textValue = (id: number) =>
                  window
                    .app!.graph.nodes.find(
                      ({ id: nodeId }) => String(nodeId) === String(id),
                    )
                    ?.widgets?.find(({ name }) => name === 'text')?.value
                return {
                  original: textValue(originalId),
                  reused: textValue(reusedId),
                }
              },
              [AGENT_SUBGRAPH_HOST_ID, AGENT_SUBGRAPH_REUSED_HOST_ID],
            ),
          )
          .toEqual({
            original: AGENT_SUBGRAPH_INITIAL_TEXT,
            reused: secondInstanceText,
          })
      })
    })

    test('applies interior widget edits to the subgraph and its host', async ({
      page,
      getAgentSocket,
    }) => {
      await test.step('open the agent-enabled workflow', async () => {
        await page.setViewportSize({ width: 1920, height: 1280 })
        await bootAgentApp(page, true, {
          onboardingCompleted: true,
          settings: { 'Comfy.VueNodes.Enabled': true },
          objectInfo: agentSubgraphNodeDefs,
          beforeNavigate: async (page) => {
            await mockAgentTurnApi(page, {
              message_id: '3818ba00-d772-4a3f-98c1-9312725b577d',
              thread_id: 'd4c016c4-3b8c-44cf-97de-1ae27e43e718',
              workflow_id: AGENT_SUBGRAPH_WORKFLOW_ID,
            })
            await mockWorkflowPersistence(page, AGENT_SUBGRAPH_WORKFLOW_ID)
          },
        })
      })

      const outboundFrames: string[] = []

      const socket = await test.step('open the agent panel', async () => {
        await loadSeedIntoActiveTab(page, subgraphWorkflow)
        const agentPanel = new AgentPanel(page)
        await agentPanel.open()
        const opened = await getAgentSocket()
        opened.onMessage((message) => outboundFrames.push(String(message)))
        return opened
      })

      await test.step('select the workflow and send an agent turn', async () => {
        const agentPanel = new AgentPanel(page)
        const composer = agentPanel.composer
        await composer.fill('Edit inside the subgraph')
        await agentPanel.root.getByRole('button', { name: 'Send' }).click()
      })

      await test.step('subscribe the follower to the workflow document', async () => {
        await expect
          .poll(() => outboundFrames, { timeout: 15_000 })
          .toContainEqual(
            expect.stringMatching(
              new RegExp(
                `doc_subscribe.*${AGENT_SUBGRAPH_WORKFLOW_ID}|${AGENT_SUBGRAPH_WORKFLOW_ID}.*doc_subscribe`,
              ),
            ),
          )
      })

      const frames = agentSubgraphInteriorFrames()
      function readLayers() {
        return page.evaluate((hostId) => {
          const graph = window.app!.graph
          const host = graph.nodes.find(
            ({ id }) => String(id) === String(hostId),
          )
          const subgraph = host ? graph.subgraphs.get(host.type) : undefined
          function interior(type: string) {
            return subgraph?.nodes
              .find((node) => node.type === type)
              ?.widgets?.map(({ name, value }) => ({ name, value }))
          }
          return {
            host: host?.widgets?.map(({ name, value }) => ({ name, value })),
            sampler: interior('KSampler'),
            textEncode: interior('CLIPTextEncode'),
          }
        }, AGENT_SUBGRAPH_HOST_ID)
      }
      function sendFrames(framesToSend: typeof frames.initial) {
        for (const frame of framesToSend) socket.send(JSON.stringify(frame))
      }

      await test.step('materialize the host and its subgraph', async () => {
        sendFrames(frames.initial)
        await expect.poll(readLayers).toMatchObject({
          host: [
            { name: 'text', value: AGENT_SUBGRAPH_INITIAL_TEXT },
            { name: 'seed', value: AGENT_SUBGRAPH_INITIAL_SEED },
          ],
        })
      })

      await test.step('apply a non-promoted interior steps edit', async () => {
        socket.send(JSON.stringify(frames.stepsEdit))
        await expect.poll(readLayers).toMatchObject({
          sampler: expect.arrayContaining([
            { name: 'steps', value: AGENT_SUBGRAPH_INTERIOR_EDITED_STEPS },
          ]),
          host: [
            { name: 'text', value: AGENT_SUBGRAPH_INITIAL_TEXT },
            { name: 'seed', value: AGENT_SUBGRAPH_INITIAL_SEED },
          ],
        })
      })

      await test.step('apply a promoted interior text edit', async () => {
        socket.send(JSON.stringify(frames.textEdit))
        await expect.poll(readLayers).toMatchObject({
          textEncode: [
            { name: 'text', value: AGENT_SUBGRAPH_INTERIOR_EDITED_TEXT },
          ],
          host: [
            { name: 'text', value: AGENT_SUBGRAPH_INTERIOR_EDITED_TEXT },
            { name: 'seed', value: AGENT_SUBGRAPH_INITIAL_SEED },
          ],
        })
        await page
          .getByRole('button', { name: 'Fit View (.)', exact: true })
          .click()
        const node = new VueNodeHelpers(page).getNodeLocator(
          String(AGENT_SUBGRAPH_HOST_ID),
        )
        await expect(node.getByRole('textbox')).toHaveValue(
          AGENT_SUBGRAPH_INTERIOR_EDITED_TEXT,
        )
        await page.screenshot({
          path: test.info().outputPath('subgraph-interior-edited.png'),
        })
        expect(outboundFrames.some((frame) => frame.includes('doc_ops'))).toBe(
          false,
        )
      })
    })

    test(
      'shows an interior edit while the user is inside the subgraph',
      {
        tag: '@vue-nodes',
      },
      async ({ page, getAgentSocket }) => {
        const nodes = new VueNodeHelpers(page)
        const interiorSteps = nodes
          .getNodeByTitle('KSampler')
          .getByRole('spinbutton', { name: 'steps', exact: true })

        await test.step('open the agent-enabled workflow', async () => {
          await page.setViewportSize({ width: 1920, height: 1280 })
          await bootAgentApp(page, true, {
            onboardingCompleted: true,
            objectInfo: agentSubgraphNodeDefs,
            beforeNavigate: async (page) => {
              await mockAgentTurnApi(page, {
                message_id: '0f2b7c1d-5e4a-4f3b-9a6c-7d8e9f0a1b2c',
                thread_id: '6c5b4a39-2817-4635-8d4e-3f2a1b0c9d8e',
                workflow_id: AGENT_SUBGRAPH_WORKFLOW_ID,
              })
              await mockWorkflowPersistence(page, AGENT_SUBGRAPH_WORKFLOW_ID)
            },
          })
        })

        const outboundFrames: string[] = []

        const socket = await test.step('open the agent panel', async () => {
          await loadSeedIntoActiveTab(page, subgraphWorkflow)
          const agentPanel = new AgentPanel(page)
          await agentPanel.open()
          const opened = await getAgentSocket()
          opened.onMessage((message) => outboundFrames.push(String(message)))
          return opened
        })

        await test.step('select the workflow and send an agent turn', async () => {
          const agentPanel = new AgentPanel(page)
          await agentPanel.sendMessage('Edit inside the subgraph')
          await expect
            .poll(() => outboundFrames, { timeout: 15_000 })
            .toContainEqual(
              expect.stringMatching(
                new RegExp(
                  `doc_subscribe.*${AGENT_SUBGRAPH_WORKFLOW_ID}|${AGENT_SUBGRAPH_WORKFLOW_ID}.*doc_subscribe`,
                ),
              ),
            )
        })

        const frames = agentSubgraphInteriorFrames()

        await test.step('materialize the host and its subgraph', async () => {
          for (const frame of frames.initial) socket.send(JSON.stringify(frame))
          await expect(
            nodes.getNodeLocator(String(AGENT_SUBGRAPH_CLIP_SOURCE_ID)),
          ).toBeVisible()
          await expect
            .poll(() =>
              page.evaluate(
                (linkId) =>
                  [...window.app!.graph.links.keys()]
                    .map(Number)
                    .includes(linkId),
                AGENT_SUBGRAPH_LINK_ID,
              ),
            )
            .toBe(true)
        })

        await test.step('the user opens the subgraph', async () => {
          await nodes.enterSubgraph(String(AGENT_SUBGRAPH_HOST_ID))
          await nextFrame(page)
          await expect(interiorSteps).toHaveValue(
            String(AGENT_SUBGRAPH_INTERIOR_INITIAL_STEPS),
          )
        })

        const outboundBeforeEdit =
          await test.step('the agent edit lands on the open subgraph view', async () => {
            const sentBeforeEdit = outboundFrames.length
            socket.send(JSON.stringify(frames.stepsEdit))

            await expect(interiorSteps).toHaveValue(
              String(AGENT_SUBGRAPH_INTERIOR_EDITED_STEPS),
            )
            return sentBeforeEdit
          })

        await test.step('the follower stayed read-only', async () => {
          const quietWindowStartedAt = Date.now()
          await expect(() => {
            expect(
              outboundFrames
                .slice(outboundBeforeEdit)
                .some((frame) => frame.includes('doc_ops')),
            ).toBe(false)
            expect(Date.now() - quietWindowStartedAt).toBeGreaterThanOrEqual(
              500,
            )
          }).toPass({ timeout: 1_000, intervals: [50, 100, 150, 200] })
        })
      },
    )

    test('keeps dependency-inverted subgraph definitions navigable', async ({
      page,
      getAgentSocket,
    }) => {
      const nodes = new VueNodeHelpers(page)
      const outerHost = nodes.getNodeLocator(String(AGENT_SUBGRAPH_HOST_ID))

      await test.step('open the agent-enabled workflow', async () => {
        await page.setViewportSize({ width: 1920, height: 1280 })
        await bootAgentApp(page, true, {
          onboardingCompleted: true,
          settings: { 'Comfy.VueNodes.Enabled': true },
          objectInfo: agentSubgraphNodeDefs,
          beforeNavigate: async (page) => {
            await mockAgentTurnApi(page, {
              message_id: 'fc35d783-3592-447b-ae39-849074a353cf',
              thread_id: '3aa821e0-933e-45eb-a3b5-63e45b875daa',
              workflow_id: AGENT_SUBGRAPH_WORKFLOW_ID,
            })
            await mockWorkflowPersistence(page, AGENT_SUBGRAPH_WORKFLOW_ID)
          },
        })
      })

      const outboundFrames: string[] = []

      const socket = await test.step('open the agent panel', async () => {
        await loadSeedIntoActiveTab(page, { nodes: [], links: [] })
        const agentPanel = new AgentPanel(page)
        await agentPanel.open()
        const opened = await getAgentSocket()
        opened.onMessage((message) => outboundFrames.push(String(message)))
        return opened
      })

      await test.step('select the workflow and subscribe the follower', async () => {
        const agentPanel = new AgentPanel(page)
        await agentPanel.sendMessage('Build the nested subgraph')
        await expect
          .poll(() => outboundFrames, { timeout: 15_000 })
          .toContainEqual(expect.stringContaining(AGENT_SUBGRAPH_WORKFLOW_ID))
      })

      await test.step('deliver definitions in reverse dependency order', async () => {
        for (const frame of agentOutOfOrderSubgraphFrames()) {
          socket.send(JSON.stringify(frame))
        }
        await expect(outerHost).toBeVisible()
        await expect(outerHost).toContainText('Outer Agent Subgraph')
      })

      await test.step('navigate into the nested definition', async () => {
        await nodes.enterSubgraph(String(AGENT_SUBGRAPH_HOST_ID))
        await nextFrame(page)

        const innerHost = nodes.getNodeLocator(String(AGENT_INNER_HOST_ID))
        await expect(innerHost).toBeVisible()
        await expect(innerHost).toContainText('New Subgraph')
        await expect(
          page.getByText('Outer Agent Subgraph', { exact: true }),
        ).toBeVisible()
        await expect(page.getByText('New Subgraph')).toBeVisible()
      })
    })

    test('keeps promoted widget defaults when the host carries extra opaque values', async ({
      page,
      getAgentSocket,
    }) => {
      await page.setViewportSize({ width: 1920, height: 1280 })
      await bootAgentApp(page, true, {
        onboardingCompleted: true,
        settings: { 'Comfy.VueNodes.Enabled': true },
        objectInfo: agentSubgraphNodeDefs,
        beforeNavigate: async (page) => {
          await mockAgentTurnApi(page, {
            message_id: '3818ba00-d772-4a3f-98c1-9312725b577d',
            thread_id: 'd4c016c4-3b8c-44cf-97de-1ae27e43e718',
            workflow_id: AGENT_SUBGRAPH_DRIFT_WORKFLOW_ID,
          })
          await mockWorkflowPersistence(page, AGENT_SUBGRAPH_DRIFT_WORKFLOW_ID)
        },
      })
      await loadSeedIntoActiveTab(page, {
        ...subgraphWorkflow,
        nodes: [],
        links: [],
      })
      const agentPanel = new AgentPanel(page)
      await agentPanel.open()
      const socket = await getAgentSocket()
      const outboundFrames: string[] = []
      socket.onMessage((message) => outboundFrames.push(String(message)))
      const composer = agentPanel.composer
      await composer.fill('Inspect the subgraph')
      await agentPanel.root.getByRole('button', { name: 'Send' }).click()

      await expect
        .poll(() => outboundFrames, { timeout: 15_000 })
        .toContainEqual(expect.stringContaining('doc_subscribe'))

      const [subscriptionFrame, catchUpFrame] = agentSubgraphWidgetDriftFrames()
      socket.send(JSON.stringify(subscriptionFrame))
      socket.send(JSON.stringify(catchUpFrame))

      await expect
        .poll(() => page.evaluate(() => window.app?.graph.nodes.length))
        .toBeGreaterThan(0)
      await page
        .getByRole('button', { name: 'Fit View (.)', exact: true })
        .click()
      const node = new VueNodeHelpers(page).getNodeByTitle('New Subgraph')
      await expect(node.getByRole('textbox')).toHaveValue(
        AGENT_SUBGRAPH_INITIAL_TEXT,
      )
      await expect(
        node.getByRole('spinbutton', { name: 'seed', exact: true }),
      ).toHaveValue(String(AGENT_SUBGRAPH_INITIAL_SEED))
    })

    test(
      'places host values by name when an edit carries an input only the document promotes',
      { tag: ['@vue-nodes'] },
      async ({ page, getAgentSocket }) => {
        await page.setViewportSize({ width: 1920, height: 1280 })
        await bootAgentApp(page, true, {
          onboardingCompleted: true,
          objectInfo: agentSubgraphNodeDefs,
          beforeNavigate: async (page) => {
            await mockAgentTurnApi(page, {
              message_id: '5a2c7e01-3b9d-4f6a-8c1e-2d7b9f0a4e63',
              thread_id: '8e4b1f2c-6a7d-4c3e-9b05-1f2a3d4c5e6f',
              workflow_id: AGENT_SUBGRAPH_DRIFT_WORKFLOW_ID,
            })
            await mockWorkflowPersistence(
              page,
              AGENT_SUBGRAPH_DRIFT_WORKFLOW_ID,
            )
          },
        })
        await loadSeedIntoActiveTab(page, subgraphWorkflow)
        const agentPanel = new AgentPanel(page)
        await agentPanel.open()
        const socket = await getAgentSocket()
        const outboundFrames: string[] = []
        socket.onMessage((message) => outboundFrames.push(String(message)))
        const composer = agentPanel.composer
        await composer.fill('Inspect the subgraph')
        await agentPanel.root.getByRole('button', { name: 'Send' }).click()

        await expect
          .poll(() => outboundFrames, { timeout: 15_000 })
          .toContainEqual(expect.stringContaining('doc_subscribe'))

        const { initial, valuesEdit } = agentSubgraphDocOnlyInputFrames()
        pushHostFrames(socket, initial)

        await page
          .getByRole('button', { name: 'Fit View (.)', exact: true })
          .click()
        const node = new VueNodeHelpers(page).getNodeLocator(
          String(AGENT_SUBGRAPH_HOST_ID),
        )
        await expect(node.getByRole('textbox')).toHaveValue(
          AGENT_SUBGRAPH_INITIAL_TEXT,
        )

        pushHostFrames(socket, [valuesEdit])

        await expect(node.getByRole('textbox')).toHaveValue(
          AGENT_SUBGRAPH_DOC_ONLY_TEXT,
        )
        await expect(
          node.getByRole('spinbutton', { name: 'seed', exact: true }),
        ).toHaveValue(String(AGENT_SUBGRAPH_DOC_ONLY_SEED))
        await expect(
          node.getByRole('spinbutton', { name: 'noise_seed', exact: true }),
        ).toHaveCount(0)
      },
    )
  },
)
