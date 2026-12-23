import { toLinkId } from '@comfyorg/graph-model/linkId'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { toRerouteId } from '@comfyorg/graph-model/rerouteId'
import {
  comfyExpect as expect,
  comfyPageFixture as test,
} from '@e2e/fixtures/ComfyPage'
import { fitToViewInstant } from '@e2e/fixtures/utils/fitToView'
import { countDifferingPixels } from '@e2e/fixtures/utils/pngComparison'
import {
  expectElementScreenshot,
  expectRegionScreenshot,
} from '@e2e/fixtures/utils/screenshotRegion'

test.describe(
  'ECS migration geometry interactions',
  { tag: ['@canvas', '@node', '@vue-nodes'] },
  () => {
    test('slot dots track the node edge while resize is still active', async ({
      comfyPage,
    }) => {
      await comfyPage.workflow.loadWorkflow('default')
      await fitToViewInstant(comfyPage)
      const node = await comfyPage.vueNodes.getFixtureByTitle('KSampler')
      const handle = node.getResizeHandle('SE')
      const outputDot = comfyPage.vueNodes.getOutputSlotConnectionDot('3', 0)
      const beforeNode = await node.boundingBox()
      const beforeDot = await outputDot.boundingBox()
      const handleBox = await handle.boundingBox()
      if (!(beforeNode && beforeDot && handleBox)) {
        throw new Error('Resize geometry is unavailable')
      }

      const start = {
        x: handleBox.x + handleBox.width / 2,
        y: handleBox.y + handleBox.height / 2,
      }
      await comfyPage.page.mouse.move(start.x, start.y)
      await comfyPage.page.mouse.down()
      try {
        await comfyPage.page.mouse.move(start.x + 160, start.y + 80, {
          steps: 10,
        })
        await comfyPage.nextFrame()

        const duringNode = await node.boundingBox()
        const duringDot = await outputDot.boundingBox()
        if (!(duringNode && duringDot)) {
          throw new Error('Live resize geometry disappeared')
        }
        expect(duringNode.width).toBeGreaterThan(beforeNode.width + 120)
        expect(duringDot.x).toBeGreaterThan(beforeDot.x + 120)
        expect(
          Math.abs(
            duringDot.x +
              duringDot.width / 2 -
              (duringNode.x + duringNode.width),
          ),
          'output dot remains on the visible right edge before pointer release',
        ).toBeLessThanOrEqual(2)
      } finally {
        await comfyPage.page.mouse.up()
      }
    })

    const slotGestureCases = [
      {
        zoom: 1,
        label: 'input',
        source: { nodeId: '1', type: 'input' },
        target: { nodeId: '4', type: 'output' },
      },
      {
        zoom: 4,
        label: 'output',
        source: { nodeId: '1', type: 'output' },
        target: { nodeId: '5', type: 'input' },
      },
      {
        zoom: 0.25,
        label: 'group member output',
        source: { nodeId: '2', type: 'output' },
        target: { nodeId: '6', type: 'input' },
      },
    ] as const
    for (const { zoom, label, source, target } of slotGestureCases) {
      test(`${label} slot dot is painted and connects at ${zoom * 100}%`, async ({
        comfyPage,
      }) => {
        await comfyPage.workflow.loadWorkflow(
          'selection/three-nodes-group-and-slot-targets',
        )
        const endpoints = await Promise.all(
          [source, target].map(async ({ nodeId: id, type }) => {
            const node = await comfyPage.nodeOps.getNodeRefById(id)
            return {
              id,
              type,
              slot: await (type === 'input'
                ? node.getInput(0)
                : node.getOutput(0)),
              dot:
                type === 'input'
                  ? comfyPage.vueNodes.getInputSlotConnectionDot(id, 0)
                  : comfyPage.vueNodes.getOutputSlotConnectionDot(id, 0),
            }
          }),
        )
        const midpoint = await comfyPage.page.evaluate(
          (slots) => {
            const [a, b] = slots.map(({ id, type }) => {
              const node = window.app!.graph.getNodeById(id)
              if (!node) throw new Error(`Node ${id} is unavailable`)
              return node.getConnectionPos(type === 'input', 0)
            })
            return { x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2 }
          },
          endpoints.map(({ id, type }) => ({ id: toNodeId(id), type })),
        )
        await comfyPage.canvasOps.centerOn(zoom, midpoint)

        const centers = []
        for (const { id, type, slot, dot } of endpoints) {
          if (zoom < 1) {
            centers.push(await slot.getPosition())
            continue
          }
          const box = await dot.boundingBox()
          if (!box) throw new Error(`${type} ${id} painted dot disappeared`)
          const painted = await dot.screenshot()
          const opacity = await dot.evaluate((element) => {
            const previous = element.style.opacity
            element.style.opacity = '0'
            return previous
          })
          let transparent: Buffer
          try {
            expect(
              await dot.boundingBox(),
              `${type} ${id} opacity preserves boundary`,
            ).toEqual(box)
            transparent = await dot.screenshot()
          } finally {
            await dot.evaluate((element, previous) => {
              element.style.opacity = previous
            }, opacity)
          }
          expect(
            await countDifferingPixels(comfyPage.page, painted, transparent),
            `${type} ${id} exact dot paint differs from opacity zero`,
          ).toBeGreaterThan(0)
          centers.push({ x: box.x + box.width / 2, y: box.y + box.height / 2 })
        }

        await comfyPage.canvasOps.dragAndDrop(centers[0], centers[1])
        await endpoints[0].slot.expectLinkCount(1, `${label} source links`)
        await endpoints[1].slot.expectLinkCount(1, `${label} target links`)
      })
    }

    for (const zoom of [1, 4]) {
      test(`reroute paint is proven at ${zoom * 100}%`, async ({
        comfyPage,
      }) => {
        await comfyPage.workflow.loadWorkflow(
          'reroute/single-native-reroute-default-workflow',
        )
        const rerouteId = toRerouteId(1)
        const readReroute = () =>
          comfyPage.page.evaluate((id) => {
            const canvas = window.app!.canvas
            const reroute = window.app!.graph.getReroute(id)
            if (!reroute) throw new Error(`Reroute ${id} is unavailable`)
            return {
              position: [...reroute.pos],
              selectedIds: [...canvas.selectedItems].map((item) => item.id),
              linkIds: [...reroute.linkIds],
            }
          }, rerouteId)
        const before = await readReroute()
        await comfyPage.canvasOps.centerOn(zoom, {
          x: before.position[0],
          y: before.position[1],
        })
        const center = await comfyPage.canvasOps.canvasPosToClientPos([
          before.position[0],
          before.position[1],
        ])
        const clip = {
          x: center.x - 20,
          y: center.y - 20,
          width: 40,
          height: 40,
        }
        const painted = await comfyPage.page.screenshot({ clip })

        await comfyPage.page.evaluate((id) => {
          const reroute = window.app!.graph.getReroute(id)
          if (!reroute) throw new Error(`Reroute ${id} is unavailable`)
          if (Object.hasOwn(reroute, 'draw')) {
            throw new Error('Reroute draw suppression cannot preserve identity')
          }
          reroute.draw = () => {}
          window.app!.canvas.setDirty(true, true)
        }, rerouteId)
        await comfyPage.nextFrame()
        let suppressed: Buffer
        try {
          suppressed = await comfyPage.page.screenshot({ clip })
          expect(
            await readReroute(),
            'draw suppression preserves graph and hit state',
          ).toEqual(before)
        } finally {
          await comfyPage.page.evaluate((id) => {
            const reroute = window.app!.graph.getReroute(id)
            if (reroute) Reflect.deleteProperty(reroute, 'draw')
            window.app!.canvas.setDirty(true, true)
          }, rerouteId)
          await comfyPage.nextFrame()
        }
        expect(
          await countDifferingPixels(comfyPage.page, painted, suppressed),
          'reroute paint differs when only reroute.draw is suppressed',
        ).toBeGreaterThan(0)
      })
    }

    test.describe('reroute drag response', () => {
      test.use({
        initialSettings: { 'Comfy.Canvas.SmartGuides.Enabled': false },
      })

      for (const zoom of [0.25, 1, 4]) {
        test(`reroute follows the post-threshold pointer delta at ${zoom * 100}%`, async ({
          comfyPage,
        }) => {
          await comfyPage.workflow.loadWorkflow(
            'reroute/single-native-reroute-default-workflow',
          )
          const rerouteId = toRerouteId(1)
          const readReroute = () =>
            comfyPage.page.evaluate((id) => {
              const reroute = window.app!.graph.getReroute(id)
              if (!reroute) throw new Error(`Reroute ${id} is unavailable`)
              return {
                position: [...reroute.pos],
                selectedIds: [...window.app!.canvas.selectedItems].map(
                  (item) => item.id,
                ),
              }
            }, rerouteId)
          const initial = await readReroute()
          await comfyPage.canvasOps.centerOn(zoom, {
            x: initial.position[0],
            y: initial.position[1],
          })
          const center = await comfyPage.canvasOps.canvasPosToClientPos([
            initial.position[0],
            initial.position[1],
          ])
          const thresholdCrossing = 8
          const responseDelta = { x: 24, y: 40 }
          await comfyPage.page.mouse.move(center.x, center.y)
          await comfyPage.page.mouse.down()
          try {
            const established =
              await test.step('cross the drag threshold on the drawn reroute', async () => {
                await comfyPage.page.mouse.move(
                  center.x + thresholdCrossing,
                  center.y + thresholdCrossing,
                )
                await comfyPage.nextFrame()
                const established = await readReroute()
                expect(
                  established.selectedIds,
                  'drawn center selects the intended reroute',
                ).toEqual([rerouteId])
                return established
              })

            await test.step('move by the response delta', async () => {
              await comfyPage.page.mouse.move(
                center.x + thresholdCrossing + responseDelta.x,
                center.y + thresholdCrossing + responseDelta.y,
              )
              await comfyPage.nextFrame()
              expect(
                (await readReroute()).position,
                'intended reroute follows the post-threshold pointer delta',
              ).toEqual([
                expect.closeTo(
                  established.position[0] + responseDelta.x / zoom,
                  4,
                ),
                expect.closeTo(
                  established.position[1] + responseDelta.y / zoom,
                  4,
                ),
              ])
            })
          } finally {
            await comfyPage.page.mouse.up()
          }
        })
      }
    })

    test(
      'renamed slot stays aligned while moving and rewiring in legacy mode',
      {
        tag: '@screenshot',
      },
      async ({ comfyPage }) => {
        await comfyPage.workflow.loadWorkflow('default')
        await comfyPage.settings.setSetting('Comfy.VueNodes.Enabled', false)
        await fitToViewInstant(comfyPage)
        await expect(comfyPage.vueNodes.nodes).toHaveCount(0)

        await comfyPage.page.evaluate((nodeId) => {
          const node = window.app!.graph.getNodeById(nodeId)
          if (!node) throw new Error('Empty Latent Image is unavailable')
          node.addOutput('custom_latent', 'LATENT')
        }, toNodeId('5'))
        await comfyPage.nextFrame()
        const sourceNode = await comfyPage.nodeOps.getNodeRefById('5')
        const targetNode = await comfyPage.nodeOps.getNodeRefById('3')
        const sourceSlot = await sourceNode.getOutput(1)
        const targetSlot = await targetNode.getInputByName('latent_image')
        const renamedLabel = 'renamed_latent'

        await targetSlot.removeLinks()

        await test.step('rename the added output slot', async () => {
          const initialSlotPosition = await sourceSlot.getPosition()
          await comfyPage.canvasOps.rightClick(
            initialSlotPosition.x,
            initialSlotPosition.y,
          )
          await comfyPage.contextMenu.clickMenuItemExact('Rename Slot')
          const { slotLabelField } = comfyPage.subgraph
          await slotLabelField.fill(renamedLabel)
          await slotLabelField.press('Enter')
          await expect(slotLabelField).toBeHidden()
        })

        await test.step('move the source node', async () => {
          await sourceNode.dragBy({ x: -100, y: 80 })
          await sourceSlot.expectLinkCount(0)
          await targetSlot.expectLinkCount(0)
        })

        await test.step('wire the renamed slot at its moved position', async () => {
          const sourceCenter = await sourceSlot.getPosition()
          const targetCenter = await targetSlot.getPosition()
          await comfyPage.canvasOps.dragAndDrop(sourceCenter, targetCenter)

          await sourceSlot.expectLinkCount(1)
          await targetSlot.expectLinkCount(1)
          expect(
            await comfyPage.page.evaluate(
              (nodeId) =>
                window.app!.graph.getNodeById(nodeId)?.outputs[1]?.label,
              toNodeId('5'),
            ),
          ).toBe(renamedLabel)
        })

        await test.step('compare the wired slot geometry', async () => {
          await comfyPage.canvasOps.moveMouseToEmptyArea()
          await comfyPage.nextFrame()
          await expectRegionScreenshot(
            comfyPage.page,
            [sourceNode, targetNode],
            'ecs-renamed-moved-wired-legacy.png',
          )
        })
      },
    )

    for (const vueNodesEnabled of [false, true]) {
      test(`remains interactive after an incompatible link gesture in ${vueNodesEnabled ? 'Nodes 2.0' : 'legacy'} mode`, async ({
        comfyPage,
      }) => {
        await comfyPage.workflow.loadWorkflow('default')
        await fitToViewInstant(comfyPage)
        await comfyPage.settings.setSetting(
          'Comfy.VueNodes.Enabled',
          vueNodesEnabled,
        )
        if (vueNodesEnabled) {
          await comfyPage.vueNodes.waitForNodes()
        } else {
          await expect(comfyPage.vueNodes.nodes).toHaveCount(0)
        }

        const sampler = await comfyPage.nodeOps.getNodeRefById('3')
        const prompt = await comfyPage.nodeOps.getNodeRefById('6')
        const output = await sampler.getOutput(0)
        const incompatibleInput = await prompt.getInputByName('clip')
        const [beforeX] = await sampler.getProperty<[number, number]>('pos')
        const originalOutputLink = await output.getLink()
        const originalInputLink = await incompatibleInput.getLink()
        expect(originalOutputLink).not.toBeNull()
        expect(originalInputLink).not.toBeNull()

        await test.step('drop the output on an incompatible input', async () => {
          await comfyPage.canvasOps.dragAndDrop(
            await output.getPosition(),
            await incompatibleInput.getPosition(),
          )
          await output.expectLinkCount(1)
          await incompatibleInput.expectLinkCount(1)
          expect(await output.getLink()).toEqual(originalOutputLink)
          expect(await incompatibleInput.getLink()).toEqual(originalInputLink)
        })

        await test.step('drag the node after the rejected gesture', async () => {
          await sampler.dragBy({ x: 80, y: 40 })
          await expect
            .poll(
              async () =>
                (await sampler.getProperty<[number, number]>('pos'))[0],
            )
            .toBeGreaterThan(beforeX)
          await expect(comfyPage.toast.toastErrors).toHaveCount(0)
        })
      })
    }

    for (const vueNodesEnabled of [false, true]) {
      test(`reroute geometry and connected link survive reload in ${vueNodesEnabled ? 'Nodes 2.0' : 'legacy'}`, async ({
        comfyPage,
      }) => {
        test.slow()
        await comfyPage.workflow.loadWorkflow(
          'reroute/single-native-reroute-default-workflow',
        )
        await comfyPage.settings.setSetting(
          'Comfy.VueNodes.Enabled',
          vueNodesEnabled,
        )
        await fitToViewInstant(comfyPage)
        await expect
          .poll(() =>
            comfyPage.page.evaluate(() => window.app!.graph.reroutes.size),
          )
          .toBe(1)
        const readConnectedLinkParent = () =>
          comfyPage.page.evaluate(
            (linkId) => window.app!.graph.links.get(linkId)?.parentId ?? null,
            toLinkId(3),
          )

        await expect.poll(readConnectedLinkParent).toBe(1)
        const saved = await comfyPage.page.evaluate(() => {
          const reroute = window.app!.graph.reroutes.values().next().value
          if (!reroute) throw new Error('Reroute was not created')
          return {
            id: reroute.id,
            parentId: reroute.parentId,
            pos: [...reroute.pos],
          }
        })

        await comfyPage.workflow.reloadAndWaitForApp()
        await comfyPage.canvasOps.expectRootReroutePositions({
          [toRerouteId(saved.id)]: { x: saved.pos[0], y: saved.pos[1] },
        })
        await expect
          .poll(() =>
            comfyPage.page.evaluate((id) => {
              const reroute = window.app!.graph.reroutes.get(id)
              return reroute?.parentId ?? null
            }, saved.id),
          )
          .toBe(saved.parentId ?? null)
        await expect.poll(readConnectedLinkParent).toBe(1)
      })

      test(`deleting rerouted endpoints preserves then prunes the floating chain in ${vueNodesEnabled ? 'Nodes 2.0' : 'legacy'}`, async ({
        comfyPage,
      }) => {
        test.slow()
        await comfyPage.workflow.loadWorkflow(
          'reroute/single-native-reroute-default-workflow',
        )
        await comfyPage.settings.setSetting(
          'Comfy.VueNodes.Enabled',
          vueNodesEnabled,
        )
        await fitToViewInstant(comfyPage)

        const stateIds = {
          floatingLinkId: toLinkId(10),
          linkId: toLinkId(3),
          nodeId: toNodeId('6'),
          rerouteId: toRerouteId(1),
        }
        const readState = async () => {
          return comfyPage.page.evaluate(
            ({ floatingLinkId, linkId, nodeId, rerouteId }) => {
              const graph = window.app!.graph
              const link = graph.links.get(linkId)
              const floatingLink = graph.floatingLinks.get(floatingLinkId)
              const reroute = graph.reroutes.get(rerouteId)
              return {
                nodeExists: Boolean(graph.getNodeById(nodeId)),
                rerouteExists: graph.reroutes.has(rerouteId),
                link: link
                  ? {
                      id: link.id,
                      originId: link.origin_id,
                      originSlot: link.origin_slot,
                      targetId: link.target_id,
                      targetSlot: link.target_slot,
                      parentId: link.parentId,
                    }
                  : null,
                rerouteLinkIds: [...(reroute?.linkIds ?? [])],
                floatingLink: floatingLink
                  ? {
                      id: floatingLink.id,
                      originId: floatingLink.origin_id,
                      originSlot: floatingLink.origin_slot,
                      targetId: floatingLink.target_id,
                      targetSlot: floatingLink.target_slot,
                      parentId: floatingLink.parentId,
                    }
                  : null,
                rerouteFloatingLinkIds: [...(reroute?.floatingLinkIds ?? [])],
              }
            },
            stateIds,
          )
        }

        await test.step('verify the connected reroute topology', async () => {
          const target = await comfyPage.nodeOps.getNodeRefById('6')
          const clipInput = await target.getInputByName('clip')
          await expect.poll(readState).toEqual({
            nodeExists: true,
            rerouteExists: true,
            link: {
              id: 3,
              originId: '4',
              originSlot: 1,
              targetId: '6',
              targetSlot: clipInput.index,
              parentId: 1,
            },
            rerouteLinkIds: [3],
            floatingLink: null,
            rerouteFloatingLinkIds: [],
          })
        })

        const beforeDelete =
          await test.step('delete the rerouted target', async () => {
            const target = await comfyPage.nodeOps.getNodeRefById('6')
            await target.click('title')
            const timestamp = Date.now()
            await comfyPage.keyboard.delete()
            return timestamp
          })

        const expectedState = {
          nodeExists: false,
          rerouteExists: true,
          link: null,
          rerouteLinkIds: [],
          floatingLink: {
            id: 10,
            originId: '4',
            originSlot: 1,
            targetId: '-1',
            targetSlot: -1,
            parentId: 1,
          },
          rerouteFloatingLinkIds: [10],
        }

        await test.step('verify and reload the floating chain', async () => {
          await expect.poll(readState).toEqual(expectedState)
          await comfyPage.workflow.waitForDraftIndexUpdatedSince(beforeDelete)
          await comfyPage.workflow.reloadAndWaitForApp()
          await expect.poll(readState).toEqual(expectedState)
        })

        await test.step('delete the remaining endpoint and reload the pruned chain', async () => {
          const source = await comfyPage.nodeOps.getNodeRefById('4')
          await source.click('title')
          const timestamp = Date.now()
          await comfyPage.keyboard.delete()
          const prunedState = {
            nodeExists: false,
            rerouteExists: false,
            link: null,
            rerouteLinkIds: [],
            floatingLink: null,
            rerouteFloatingLinkIds: [],
          }
          await expect.poll(readState).toEqual(prunedState)
          await comfyPage.workflow.waitForDraftIndexUpdatedSince(timestamp)
          await comfyPage.workflow.reloadAndWaitForApp()
          await expect.poll(readState).toEqual(prunedState)
        })
      })

      test(`recovers from empty link search and malformed clipboard in ${vueNodesEnabled ? 'Nodes 2.0' : 'legacy'}`, async ({
        comfyPage,
      }) => {
        await comfyPage.workflow.loadWorkflow('default')
        await fitToViewInstant(comfyPage)
        await comfyPage.settings.setSetting(
          'Comfy.VueNodes.Enabled',
          vueNodesEnabled,
        )
        await comfyPage.settings.setSetting(
          'Comfy.LinkRelease.Action',
          'search box',
        )
        const sampler = await comfyPage.nodeOps.getNodeRefById('3')
        const output = await sampler.getOutput(0)
        const [beforeX] = await sampler.getProperty<[number, number]>('pos')

        await test.step('cancel an empty link search', async () => {
          const outputPosition = await output.getPosition()
          await comfyPage.canvasOps.dragAndDrop(outputPosition, {
            x: 1000,
            y: 600,
          })
          await expect(comfyPage.searchBoxV2.input).toBeVisible()
          await comfyPage.searchBoxV2.dismiss()
        })

        const afterLinkSearchX =
          await test.step('drag after search cancellation', async () => {
            await sampler.dragBy({ x: 30, y: 15 })
            await expect
              .poll(
                async () =>
                  (await sampler.getProperty<[number, number]>('pos'))[0],
              )
              .toBeGreaterThan(beforeX)
            const [afterLinkSearchX] =
              await sampler.getProperty<[number, number]>('pos')
            return afterLinkSearchX
          })

        await test.step('cancel a malformed paste', async () => {
          await comfyPage.page
            .context()
            .grantPermissions(['clipboard-read', 'clipboard-write'])
          await comfyPage.page.evaluate(async () => {
            await navigator.clipboard.writeText('{ malformed workflow')
          })
          const nodeCount = await comfyPage.nodeOps.getGraphNodesCount()
          await comfyPage.clipboard.paste()
          await comfyPage.page.keyboard.press('Escape')
          await expect
            .poll(() => comfyPage.nodeOps.getGraphNodesCount())
            .toBe(nodeCount)
        })

        await test.step('drag after paste cancellation', async () => {
          await sampler.dragBy({ x: 60, y: 30 })
          await expect
            .poll(
              async () =>
                (await sampler.getProperty<[number, number]>('pos'))[0],
            )
            .toBeGreaterThan(afterLinkSearchX)
          await expect(comfyPage.toast.toastErrors).toHaveCount(0)
        })
      })
    }

    for (const vueNodesEnabled of [false, true]) {
      test(`Send to Back reverses overlap selection in ${vueNodesEnabled ? 'Nodes 2.0' : 'legacy'}`, async ({
        comfyPage,
      }) => {
        await comfyPage.workflow.loadWorkflow('default')
        await comfyPage.settings.setSetting(
          'Comfy.VueNodes.Enabled',
          vueNodesEnabled,
        )
        await fitToViewInstant(comfyPage)
        await comfyPage.page.evaluate(
          (nodeIds) => {
            const graph = window.app!.graph
            const canvas = window.app!.canvas
            const lower = graph.getNodeById(nodeIds[0])
            const upper = graph.getNodeById(nodeIds[1])
            if (!(lower && upper))
              throw new Error('Overlap nodes are unavailable')
            lower.title = 'Lower overlap node'
            upper.title = 'Upper overlap node'
            upper.pos = [...lower.pos]
            canvas.bringToFront(upper)
            canvas.deselectAllNodes()
            canvas.setDirty(true, true)
          },
          [toNodeId('6'), toNodeId('7')] as const,
        )
        await comfyPage.nextFrame()
        const lower = await comfyPage.nodeOps.getNodeRefById('6')
        const overlapPosition = await lower.getTitlePosition()
        const overlap = await comfyPage.canvasOps.toAbsolute(overlapPosition)

        const firstClickAt =
          await test.step('click the overlap to select the upper node', async () => {
            await comfyPage.canvasOps.mouseClickAt(overlapPosition)
            await expect
              .poll(() => comfyPage.nodeOps.getSelectedNodeIds())
              .toEqual([toNodeId('7')])
            return comfyPage.page.evaluate(() => performance.now())
          })

        await test.step('Send to Back repaints the overlap', async () => {
          await comfyPage.page.evaluate(() => {
            window.app!.canvas.deselectAllNodes()
            window.app!.canvas.setDirty(true, true)
          })
          await comfyPage.nextFrame()
          const before = await comfyPage.page.screenshot({
            clip: {
              x: overlap.x - 40,
              y: overlap.y - 14,
              width: 180,
              height: 70,
            },
          })

          await comfyPage.page.evaluate((nodeId) => {
            const graph = window.app!.graph
            const node = graph.getNodeById(nodeId)
            if (!node) throw new Error('Upper overlap node is unavailable')
            window.app!.canvas.sendToBack(node)
            window.app!.canvas.deselectAllNodes()
            window.app!.canvas.setDirty(true, true)
          }, toNodeId('7'))
          await comfyPage.nextFrame()
          const after = await comfyPage.page.screenshot({
            clip: {
              x: overlap.x - 40,
              y: overlap.y - 14,
              width: 180,
              height: 70,
            },
          })
          expect(
            after.equals(before),
            'Send to Back changes overlap paint without a selection highlight',
          ).toBe(false)
        })

        await test.step('click the overlap to select the lower node', async () => {
          await expect
            .poll(() =>
              comfyPage.page.evaluate(
                (clickedAt) => performance.now() - clickedAt > 300,
                firstClickAt,
              ),
            )
            .toBe(true)
          await comfyPage.canvasOps.mouseClickAt(overlapPosition)
          await expect
            .poll(() => comfyPage.nodeOps.getSelectedNodeIds())
            .toEqual([toNodeId('6')])
        })
      })
    }

    test(
      'overlapping multiline text remains clipped to each node',
      { tag: '@screenshot' },
      async ({ comfyPage }) => {
        await comfyPage.workflow.loadWorkflow('default')
        await fitToViewInstant(comfyPage)
        await comfyPage.page.evaluate((nodeId) => {
          const sampler = window.app!.graph.getNodeById(nodeId)
          if (!sampler) throw new Error('KSampler is unavailable')
          const seed = sampler.widgets?.find((widget) => widget.name === 'seed')
          if (!seed) throw new Error('Seed widget is unavailable')
          seed.value = 123456789
          sampler.setDirtyCanvas(true, true)
        }, toNodeId('3'))
        for (const vueNodesEnabled of [false, true]) {
          await test.step(`${vueNodesEnabled ? 'Nodes 2.0' : 'legacy'} clips overlapping text`, async () => {
            await comfyPage.settings.setSetting(
              'Comfy.VueNodes.Enabled',
              vueNodesEnabled,
            )
            if (vueNodesEnabled) {
              await comfyPage.vueNodes.waitForNodes()
            } else {
              await expect(comfyPage.vueNodes.nodes).toHaveCount(0)
            }
            await fitToViewInstant(comfyPage)
            const first = await comfyPage.nodeOps.getNodeRefById('6')
            const second = await comfyPage.nodeOps.getNodeRefById('7')
            const [firstX, firstY] =
              await first.getProperty<[number, number]>('pos')
            const targetPosition: [number, number] = [firstX + 100, firstY + 70]
            await comfyPage.page.evaluate(
              ([nodeId, position]) => {
                const node = window.app!.graph.getNodeById(nodeId)
                if (!node) throw new Error('Text node is unavailable')
                node.pos = position
                node.setDirtyCanvas(true, true)
              },
              [toNodeId('7'), targetPosition] as const,
            )
            await expect
              .poll(async () => [
                ...(await second.getProperty<[number, number]>('pos')),
              ])
              .toEqual(targetPosition)
            await comfyPage.page.evaluate(() => {
              window.app!.canvas.deselectAllNodes()
            })
            await comfyPage.canvasOps.moveMouseToEmptyArea()
            await comfyPage.nextFrame()
            await expectRegionScreenshot(
              comfyPage.page,
              [first, second],
              `ecs-overlapping-text-${vueNodesEnabled ? 'vue' : 'legacy'}.png`,
              { padding: 20 },
            )
          })
        }
      },
    )

    test(
      'node title and widget labels remain rendered at text zoom extremes',
      { tag: '@screenshot' },
      async ({ comfyPage }) => {
        await comfyPage.workflow.loadWorkflow('default')
        await fitToViewInstant(comfyPage)
        const sampler = await comfyPage.vueNodes.getFixtureByTitle('KSampler')
        await comfyPage.page.evaluate((nodeId) => {
          const node = window.app!.graph.getNodeById(nodeId)
          if (!node) throw new Error('KSampler is unavailable')
          const seed = node.widgets?.find((widget) => widget.name === 'seed')
          if (!seed) throw new Error('Seed widget is unavailable')
          seed.value = 123456789
          node.setDirtyCanvas(true, true)
        }, toNodeId('3'))
        await comfyPage.vueNodes.selectNode('3')
        for (const zoom of [0.5, 2]) {
          await test.step(`text renders at ${zoom * 100}%`, async () => {
            await comfyPage.page.evaluate(
              ([scale, nodeId]) => {
                const canvas = window.app!.canvas
                const node = window.app!.graph.getNodeById(nodeId)
                if (!node) throw new Error('KSampler is unavailable')
                const [x, y, width, height] = node.boundingRect
                canvas.ds.scale = scale
                canvas.ds.offset = [
                  canvas.canvas.width / 2 / scale - (x + width / 2),
                  canvas.canvas.height / 2 / scale - (y + height / 2),
                ]
                canvas.setDirty(true, true)
              },
              [zoom, toNodeId('3')] as const,
            )
            await comfyPage.nextFrame()
            await expect(sampler.title).toBeVisible()
            const seedLabel = sampler.root.getByText('seed', { exact: true })
            await expect(seedLabel).toBeVisible()
            await expectElementScreenshot(
              sampler.title,
              `ecs-title-zoom-${zoom * 100}.png`,
            )
            await expectElementScreenshot(
              seedLabel,
              `ecs-seed-label-zoom-${zoom * 100}.png`,
            )
          })
        }
      },
    )
  },
)
