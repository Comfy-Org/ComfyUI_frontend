import {
  comfyExpect as expect,
  comfyPageFixture as test
} from '@e2e/fixtures/ComfyPage'

test.describe(
  'ECS migration: undo/redo',
  { tag: ['@canvas', '@workflow'] },
  () => {
    test.use({
      initialSettings: {
        'Comfy.UseNewMenu': 'Top',
        'Comfy.Workflow.WorkflowTabsPosition': 'Topbar'
      }
    })

    test.afterEach(async ({ comfyPage }) => {
      await comfyPage.workflow.setupWorkflowsDirectory({})
    })

    for (const vueNodesEnabled of [false, true]) {
      test(`moving a node can be undone and a second redo is a no-op (${vueNodesEnabled ? 'Vue' : 'LiteGraph'})`, async ({
        comfyPage
      }) => {
        await comfyPage.settings.setSetting(
          'Comfy.VueNodes.Enabled',
          vueNodesEnabled
        )
        await comfyPage.workflow.loadWorkflow('default')
        if (vueNodesEnabled) await comfyPage.vueNodes.waitForNodes()
        const node = await comfyPage.nodeOps.getNodeRefById('3')
        const initialPosition = await node.getBounding()

        const movedPosition = await test.step('Move the node', async () => {
          await node.dragBy({ x: 120, y: 80 })
          await expect
            .poll(() => node.getBounding())
            .not.toEqual(initialPosition)
          return node.getBounding()
        })

        await test.step('Undo the node move', async () => {
          await comfyPage.keyboard.undo()
          await expect.poll(() => node.getBounding()).toEqual(initialPosition)
        })

        await test.step('Redo the node move', async () => {
          await comfyPage.keyboard.redo()
          await expect.poll(() => node.getBounding()).toEqual(movedPosition)
        })

        await test.step('A second redo leaves the node unchanged', async () => {
          await comfyPage.keyboard.redo()
          await expect.poll(() => node.getBounding()).toEqual(movedPosition)
        })

        await expect(comfyPage.toast.toastErrors).toHaveCount(0)
      })
    }

    test('moving a group by its title can be undone', async ({ comfyPage }) => {
      await comfyPage.workflow.loadWorkflow('selection/three-nodes-and-group')
      const initialPosition = await comfyPage.canvasOps.getGroupPosition('Pair')
      const containedNode = await comfyPage.nodeOps.getNodeRefById('2')
      const initialNodePosition = await containedNode.getBounding()

      await test.step('Move the group', async () => {
        await comfyPage.canvasOps.dragGroup({
          name: 'Pair',
          deltaX: 100,
          deltaY: 60
        })
        await expect
          .poll(() => comfyPage.canvasOps.getGroupPosition('Pair'))
          .not.toEqual(initialPosition)
        await expect
          .poll(() => containedNode.getBounding())
          .not.toEqual(initialNodePosition)
      })

      await test.step('Undo the group move', async () => {
        await comfyPage.keyboard.undo()
        await expect
          .poll(() => comfyPage.canvasOps.getGroupPosition('Pair'))
          .toEqual(initialPosition)
        await expect
          .poll(() => containedNode.getBounding())
          .toEqual(initialNodePosition)
      })
    })

    for (const vueNodesEnabled of [false, true]) {
      test(
        `changing a widget value can be undone and redone (${vueNodesEnabled ? 'Vue' : 'LiteGraph'})`,
        { tag: ['@widget'] },
        async ({ comfyPage }) => {
          await comfyPage.settings.setSetting(
            'Comfy.VueNodes.Enabled',
            vueNodesEnabled
          )
          await comfyPage.workflow.loadWorkflow('default')
          if (vueNodesEnabled) await comfyPage.vueNodes.waitForNodes()
          const node = await comfyPage.nodeOps.getNodeRefById('3')
          const steps = await node.getWidget(2)
          const initialValue = await steps.getValue()

          const changedValue =
            await test.step('Change the widget value', async () => {
              if (vueNodesEnabled) {
                await comfyPage.vueNodes.editAndCommitNumber(
                  'KSampler',
                  'steps',
                  '31'
                )
              } else {
                await steps.dragHorizontal(80)
              }
              await expect.poll(() => steps.getValue()).not.toBe(initialValue)
              return steps.getValue()
            })

          await test.step('Undo the widget change', async () => {
            await comfyPage.keyboard.undo()
            await expect.poll(() => steps.getValue()).toBe(initialValue)
          })

          await test.step('Redo the widget change', async () => {
            await comfyPage.keyboard.redo()
            await expect.poll(() => steps.getValue()).toBe(changedValue)
          })
        }
      )
    }

    test(
      'three mixed Vue Nodes edits can be undone and redone in order',
      {
        tag: ['@vue-nodes', '@widget']
      },
      async ({ comfyPage, comfyMouse }) => {
        await comfyPage.workflow.loadWorkflow('default')
        await expect.poll(() => comfyPage.workflow.getUndoQueueSize()).toBe(0)
        const node = await comfyPage.nodeOps.getNodeRefById('3')
        const initialPosition = await node.getBounding()
        const ksampler = await comfyPage.vueNodes.getFixtureByTitle('KSampler')

        const movedPosition =
          await test.step('Move the KSampler node', async () => {
            await comfyMouse.dragElementBy(ksampler.title, { x: 100, y: 50 })
            await expect
              .poll(() => node.getBounding())
              .not.toEqual(initialPosition)
            await expect
              .poll(() => comfyPage.workflow.getUndoQueueSize())
              .toBe(1)
            await comfyPage.workflow.waitForHistorySettled()
            return node.getBounding()
          })

        const input = comfyPage.vueNodes.getNumberWidgetInput(
          'KSampler',
          'steps'
        )
        const initialSteps = await input.inputValue()

        await test.step('Change the KSampler steps value', async () => {
          await comfyPage.vueNodes.editAndCommitNumber(
            'KSampler',
            'steps',
            '31'
          )
          await expect
            .poll(async () => (await node.getWidget(2)).getValue())
            .toBe(31)
          await expect.poll(() => comfyPage.workflow.getUndoQueueSize()).toBe(2)
          await comfyPage.workflow.waitForHistorySettled()
        })

        const initialNodeCount = await comfyPage.nodeOps.getGraphNodesCount()

        await test.step('Add a Note node', async () => {
          await comfyPage.searchBoxV2.addNode('Note')
          await expect
            .poll(() => comfyPage.nodeOps.getGraphNodesCount())
            .toBe(initialNodeCount + 1)
          await expect.poll(() => comfyPage.workflow.getUndoQueueSize()).toBe(3)
        })

        const expectState = async (
          position: typeof initialPosition,
          steps: string,
          nodeCount: number
        ) => {
          await expect.poll(() => node.getBounding()).toEqual(position)
          await expect(input).toHaveValue(steps)
          await expect
            .poll(() => comfyPage.nodeOps.getGraphNodesCount())
            .toBe(nodeCount)
        }

        await test.step('Undo removes only the Note node', async () => {
          await comfyPage.keyboard.undo()
          await expectState(movedPosition, '31', initialNodeCount)
        })

        await test.step('Undo restores only the steps value', async () => {
          await comfyPage.keyboard.undo()
          await expectState(movedPosition, initialSteps, initialNodeCount)
        })

        await test.step('Undo restores only the node position', async () => {
          await comfyPage.keyboard.undo()
          await expectState(initialPosition, initialSteps, initialNodeCount)
        })

        await test.step('Redo reapplies only the node move', async () => {
          await comfyPage.keyboard.redo()
          await expectState(movedPosition, initialSteps, initialNodeCount)
        })

        await test.step('Redo reapplies only the steps value', async () => {
          await comfyPage.keyboard.redo()
          await expectState(movedPosition, '31', initialNodeCount)
        })

        await test.step('Redo restores only the Note node', async () => {
          await comfyPage.keyboard.redo()
          await expectState(movedPosition, '31', initialNodeCount + 1)
        })
      }
    )

    test.describe('compound graph history', () => {
      test.use({
        initialSettings: {
          'Comfy.UseNewMenu': 'Top',
          'Comfy.Workflow.WorkflowTabsPosition': 'Topbar',
          'Comfy.LinkRelease.Action': 'no action'
        }
      })

      test(
        'undoes and redoes the complete compound graph edit chain',
        { tag: ['@vue-nodes', '@widget'] },
        async ({ comfyPage }) => {
          test.slow()
          await comfyPage.menu.topbar.triggerTopbarCommand(['New'])
          await expect
            .poll(() => comfyPage.nodeOps.getGraphNodesCount())
            .toBe(0)
          await expect.poll(() => comfyPage.workflow.getUndoQueueSize()).toBe(0)

          const getSnapshot = () =>
            comfyPage.page.evaluate(() => ({
              nodes: window
                .app!.graph.nodes.map((node) => ({
                  id: String(node.id),
                  type: node.type,
                  position: [...node.pos],
                  widgets: (node.widgets ?? []).map(({ name, value }) => ({
                    name,
                    value: value ?? null
                  }))
                }))
                .sort((left, right) => left.id.localeCompare(right.id)),
              links: [...window.app!.graph.links.values()]
                .map((link) => ({
                  originId: String(link.origin_id),
                  originSlot: link.origin_slot,
                  targetId: String(link.target_id),
                  targetSlot: link.target_slot
                }))
                .sort((left, right) =>
                  JSON.stringify(left).localeCompare(JSON.stringify(right))
                )
            }))
          const snapshots = [await getSnapshot()]
          const checkpointNames = ['empty graph']
          const checkpoint = async (name: string) => {
            await expect
              .poll(() => comfyPage.workflow.getUndoQueueSize())
              .toBe(snapshots.length)
            let snapshot: Awaited<ReturnType<typeof getSnapshot>> | undefined
            await expect
              .poll(async () => {
                const current = await getSnapshot()
                const isStable =
                  snapshot !== undefined &&
                  JSON.stringify(current) === JSON.stringify(snapshot)
                snapshot = current
                return isStable
              })
              .toBe(true)
            if (snapshot === undefined)
              throw new Error('Snapshot was not captured')
            snapshots.push(snapshot)
            checkpointNames.push(name)
          }

          await test.step('Create a checkpoint loader', async () => {
            await comfyPage.searchBoxV2.addNode('Load Checkpoint', {
              position: { x: 250, y: 250 }
            })
            await expect
              .poll(() => comfyPage.nodeOps.getGraphNodesCount())
              .toBe(1)
            await checkpoint('checkpoint loader created')
          })

          const loader = await comfyPage.nodeOps.getNodeRefByType(
            'CheckpointLoaderSimple'
          )

          await test.step('Create a KSampler', async () => {
            await comfyPage.searchBoxV2.addNode('KSampler', {
              position: { x: 650, y: 250 }
            })
            await expect
              .poll(() => comfyPage.nodeOps.getGraphNodesCount())
              .toBe(2)
            await checkpoint('KSampler created')
          })

          const sampler = await comfyPage.nodeOps.getNodeRefByType('KSampler')

          const output = await loader.getOutput(0)
          const samplerInput = await sampler.getInput(0)

          await test.step('Connect the loader to the sampler', async () => {
            await loader.connectOutput(0, sampler, 0)
            await output.expectLinkCount(1)
            await samplerInput.expectLinkCount(1)
            await comfyPage.canvasOps.click({ x: 600, y: 650 })
            await checkpoint('nodes connected')
          })

          await test.step('Move the checkpoint loader', async () => {
            await loader.dragBy({ x: 90, y: 60 })
            await checkpoint('checkpoint loader moved')
          })

          await test.step('Move the KSampler', async () => {
            await sampler.dragBy({ x: 70, y: 100 })
            await checkpoint('KSampler moved')
          })

          await test.step('Change the KSampler steps value', async () => {
            await comfyPage.vueNodes.editAndCommitNumber(
              'KSampler',
              'steps',
              '31'
            )
            await expect
              .poll(async () =>
                (await sampler.getWidgetByName('steps')).getValue()
              )
              .toBe(31)
            await checkpoint('steps value changed')
          })

          await test.step('Change the KSampler CFG value', async () => {
            await comfyPage.vueNodes.editAndCommitNumber(
              'KSampler',
              'cfg',
              '9.5'
            )
            await expect
              .poll(async () =>
                (await sampler.getWidgetByName('cfg')).getValue()
              )
              .toBe(9.5)
            await checkpoint('CFG value changed')
          })

          await test.step('Disconnect the loader from the sampler', async () => {
            await comfyPage.canvasOps.dragAndDrop(
              await samplerInput.getPosition(),
              { x: 900, y: 650 }
            )
            await samplerInput.expectLinkCount(0)
            await output.expectLinkCount(0)
            await comfyPage.canvasOps.click({ x: 600, y: 650 })
            await checkpoint('nodes disconnected')
          })

          await test.step('Reconnect the loader to the sampler', async () => {
            await expect
              .poll(async () => {
                const [source, target] = await Promise.all([
                  output.getPosition(),
                  samplerInput.getPosition()
                ])
                return target.x - source.x
              })
              .toBeGreaterThan(100)
            await loader.connectOutput(0, sampler, 0)
            await output.expectLinkCount(1)
            await samplerInput.expectLinkCount(1)
            await comfyPage.canvasOps.click({ x: 600, y: 650 })
            await checkpoint('nodes reconnected')
          })

          await test.step('Delete the KSampler', async () => {
            await sampler.delete()
            await expect
              .poll(() => comfyPage.nodeOps.getGraphNodesCount())
              .toBe(1)
            await output.expectLinkCount(0)
            await checkpoint('KSampler deleted')
          })

          await test.step('Undo the complete edit chain', async () => {
            for (let index = snapshots.length - 2; index >= 0; index--) {
              await test.step(`Undo to ${checkpointNames[index]}`, async () => {
                await comfyPage.keyboard.undo()
                await expect.poll(getSnapshot).toEqual(snapshots[index])
              })
            }
          })

          await test.step('Redo the complete edit chain', async () => {
            for (let index = 1; index < snapshots.length; index++) {
              await test.step(`Redo to ${checkpointNames[index]}`, async () => {
                await comfyPage.keyboard.redo()
                await expect.poll(getSnapshot).toEqual(snapshots[index])
              })
            }
          })

          await expect(comfyPage.toast.toastErrors).toHaveCount(0)
        }
      )
    })

    test.describe('box selection history', () => {
      test.use({
        initialSettings: {
          'Comfy.UseNewMenu': 'Top',
          'Comfy.Workflow.WorkflowTabsPosition': 'Topbar',
          'Comfy.Canvas.LeftMouseClickBehavior': 'select'
        }
      })

      for (const { renderer, tag } of [
        { renderer: 'LiteGraph', tag: [] },
        { renderer: 'Vue', tag: ['@vue-nodes'] }
      ]) {
        test(
          `box-selected linked nodes undo their delete, then their move (${renderer})`,
          {
            tag
          },
          async ({ comfyPage }) => {
            await comfyPage.workflow.loadWorkflow('default')
            const ids = ['3', '8', '9']
            const initial = await comfyPage.nodeOps.getNodeLinkSnapshot()
            expect(initial.links).toEqual(
              expect.arrayContaining(['3:0->8:0', '8:0->9:0'])
            )

            const moved =
              await test.step('Box-select and drag three linked nodes', async () => {
                await comfyPage.nodeOps.boxSelectNodes(ids)
                await expect
                  .poll(async () =>
                    (await comfyPage.nodeOps.getSelectedNodeIds())
                      .map(String)
                      .sort()
                  )
                  .toEqual(ids)
                await (
                  await comfyPage.nodeOps.getNodeRefById('3')
                ).dragBy({
                  x: 91,
                  y: 67
                })
                await expect
                  .poll(() => comfyPage.workflow.getUndoQueueSize())
                  .toBe(1)
                const snapshot = await comfyPage.nodeOps.getNodeLinkSnapshot()
                const delta = (id: string) => {
                  const before = initial.nodes.find((node) => node.id === id)!
                  const after = snapshot.nodes.find((node) => node.id === id)!
                  return after.position.map(
                    (value, axis) => value - before.position[axis]
                  )
                }
                const [dx, dy] = delta('3')
                expect(dx).not.toBe(0)
                expect(dy).not.toBe(0)
                expect(ids.map(delta)).toEqual(ids.map(() => [dx, dy]))
                expect(snapshot.links).toEqual(initial.links)
                return snapshot
              })

            await test.step('Delete the selection', async () => {
              await comfyPage.keyboard.delete()
              await expect
                .poll(() => comfyPage.nodeOps.getGraphNodesCount())
                .toBe(initial.nodes.length - ids.length)
            })

            await test.step('Undo restores the moved nodes and their links', async () => {
              await comfyPage.keyboard.undo()
              await expect
                .poll(() => comfyPage.nodeOps.getNodeLinkSnapshot())
                .toEqual(moved)
            })

            await test.step('Undo restores the original positions', async () => {
              await comfyPage.keyboard.undo()
              await expect
                .poll(() => comfyPage.nodeOps.getNodeLinkSnapshot())
                .toEqual(initial)
            })
          }
        )
      }
    })

    test.describe('workflow tab history', () => {
      test.use({
        initialSettings: {
          'Comfy.UseNewMenu': 'Top',
          'Comfy.Workflow.WorkflowTabsPosition': 'Topbar',
          'Comfy.VueNodes.Enabled': false
        }
      })

      test('undo remains scoped to the edited workflow after switching tabs', async ({
        comfyPage
      }) => {
        await comfyPage.workflow.loadWorkflow('default')
        await comfyPage.workflow.setupWorkflowsDirectory({})
        await comfyPage.menu.topbar.saveWorkflowOverwriting('Undo Tab A')
        await expect.poll(() => comfyPage.workflow.getUndoQueueSize()).toBe(0)
        const node = await comfyPage.nodeOps.getNodeRefById('3')
        const initialPosition = await node.getProperty<[number, number]>('pos')

        await test.step('Move a node in Tab A', async () => {
          await node.dragBy({ x: 100, y: 50 })
          await expect
            .poll(() => node.getProperty<[number, number]>('pos'))
            .not.toEqual(initialPosition)
          await expect.poll(() => comfyPage.workflow.getUndoQueueSize()).toBe(1)
        })

        const tabsBeforeNew = await comfyPage.menu.topbar.getTabNames()

        await test.step('Open a fresh Tab B', async () => {
          await comfyPage.menu.topbar.triggerTopbarCommand(['New'])
          await expect
            .poll(() => comfyPage.nodeOps.getGraphNodesCount())
            .toBe(0)
          await comfyPage.menu.topbar.saveWorkflowOverwriting('Undo Tab B')
        })

        const tabBName = 'Undo Tab B'
        const tabsAfterNew = await comfyPage.menu.topbar.getTabNames()
        expect(
          tabsAfterNew.filter((name) => !tabsBeforeNew.includes(name))
        ).toEqual([tabBName])
        const tabB = comfyPage.menu.topbar.getWorkflowTab(tabBName)
        await expect(tabB).toBeVisible()

        await test.step('Undo is isolated in the fresh tab', async () => {
          await expect.poll(() => comfyPage.workflow.getUndoQueueSize()).toBe(0)
          await comfyPage.keyboard.undo()
          await expect
            .poll(() => comfyPage.nodeOps.getGraphNodesCount())
            .toBe(0)
        })

        await test.step('Undo the edit after returning to Tab A', async () => {
          await comfyPage.workflow.switchToTab('Undo Tab A')
          await expect
            .poll(() => comfyPage.nodeOps.getGraphNodesCount())
            .toBe(7)
          await expect.poll(() => comfyPage.workflow.getUndoQueueSize()).toBe(1)
          await expect
            .poll(() => node.getProperty<[number, number]>('pos'))
            .not.toEqual(initialPosition)
          await expect(async () => {
            await comfyPage.menu.topbar.triggerTopbarCommand(['Edit', 'Undo'])
          }).toPass({ timeout: 5000 })
          await expect
            .poll(() => node.getProperty<[number, number]>('pos'))
            .toEqual(initialPosition)
        })

        await test.step('Tab B remains empty after Tab A undo', async () => {
          await comfyPage.workflow.switchToTab(tabBName)
          await expect
            .poll(() => comfyPage.nodeOps.getGraphNodesCount())
            .toBe(0)
        })
      })
    })
  }
)
