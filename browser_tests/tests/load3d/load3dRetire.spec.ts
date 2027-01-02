import {
  comfyExpect as expect,
  comfyPageFixture as test,
} from '@e2e/fixtures/ComfyPage'
import { render3dNodeDef } from '@e2e/fixtures/data/render3dNodeDef'

test.describe(
  'Load 3D conversion',
  { tag: ['@vue-nodes', '@node', '@oss'] },
  () => {
    const workflow = 'load3d/load3d_retire'
    const convertOne = 'Convert to Load 3D (Advanced) + Render 3D'
    const convertAll =
      'Convert All Load 3D Nodes to Load 3D (Advanced) + Render 3D'

    test.beforeEach(async ({ comfyPage }) => {
      await comfyPage.page.evaluate(
        async (def) => window.app!.registerNodeDef(def.name, def),
        render3dNodeDef,
      )
      await comfyPage.workflow.loadWorkflow(workflow)
    })

    test('Converts one Load 3D from its node menu and undoes it', async ({
      comfyPage,
    }) => {
      const nodesAndLinks = async () => {
        const { nodes, links } = await comfyPage.workflow.getExportedWorkflow()
        return { types: nodes.map((node) => [node.id, node.type]), links }
      }
      const before = await nodesAndLinks()

      await test.step('Open the menu of the Load 3D node', async () => {
        const { header } =
          await comfyPage.vueNodes.getFixtureByTitle('Chair viewer')
        await comfyPage.contextMenu.openForVueNode(header)
        await expect(comfyPage.contextMenu.menuItem('Repair')).toBeVisible()
      })

      await test.step('Convert it', async () => {
        await comfyPage.contextMenu.clickMenuItemExact(convertOne)
        await expect(
          comfyPage.toast.withText(
            'Converted 1 Load 3D node to Load 3D (Advanced) + Render 3D',
          ),
        ).toBeVisible()
        const { nodes, links } = await comfyPage.workflow.getExportedWorkflow()
        const [loader] = nodes.filter((node) => node.type === 'Load3DAdvanced')
        const [render] = nodes.filter((node) => node.type === 'Render3D')
        expect(
          Object.fromEntries(nodes.map((node) => [node.id, node.type])),
        ).toEqual({
          2: 'PreviewImage',
          3: 'PreviewAny',
          4: 'Load3D',
          5: 'PreviewAny',
          [loader.id]: 'Load3DAdvanced',
          [render.id]: 'Render3D',
        })
        expect(loader.properties).toMatchObject({
          'Camera Config': { fov: 35 },
          'Last Time Model File': 'chair.glb',
        })
        expect(loader.widgets_values).toEqual(
          expect.arrayContaining([512, 768]),
        )
        expect(links).toEqual(
          expect.arrayContaining([
            [expect.any(Number), render.id, 0, 2, 0, 'IMAGE'],
            [expect.any(Number), loader.id, 2, 3, 0, 'LOAD3D_CAMERA'],
            [expect.any(Number), loader.id, 0, render.id, 0, 'FILE_3D'],
            [
              expect.any(Number),
              loader.id,
              1,
              render.id,
              1,
              'LOAD3D_MODEL_INFO',
            ],
            [expect.any(Number), loader.id, 2, render.id, 2, 'LOAD3D_CAMERA'],
          ]),
        )
        expect(links).toHaveLength(6)
      })

      await test.step('Undo', async () => {
        await comfyPage.keyboard.undo()
        await expect.poll(nodesAndLinks).toEqual(before)
      })
    })

    test('Converts one Load 3D to Get 3D Components and Render Mesh at the same size', async ({
      comfyPage,
    }) => {
      const { header } =
        await comfyPage.vueNodes.getFixtureByTitle('Chair viewer')
      await comfyPage.contextMenu.openForVueNode(header)
      await comfyPage.contextMenu.clickMenuItemExact(
        'Convert to Load 3D (Advanced) + Render Mesh',
      )

      await expect(
        comfyPage.toast.withText(
          'Converted 1 Load 3D node to Load 3D (Advanced) + Render Mesh',
        ),
      ).toBeVisible()
      const { nodes, links } = await comfyPage.workflow.getExportedWorkflow()
      const [loader] = nodes.filter((node) => node.type === 'Load3DAdvanced')
      const [components] = nodes.filter(
        (node) => node.type === 'Get3DComponents',
      )
      const [render] = nodes.filter((node) => node.type === 'RenderMesh')
      const slot = (name: string) =>
        render.inputs?.findIndex((input) => input.name === name)
      expect(
        Object.fromEntries(nodes.map((node) => [node.id, node.type])),
      ).toEqual({
        2: 'PreviewImage',
        3: 'PreviewAny',
        4: 'Load3D',
        5: 'PreviewAny',
        [loader.id]: 'Load3DAdvanced',
        [components.id]: 'Get3DComponents',
        [render.id]: 'RenderMesh',
      })
      expect(render.widgets_values).toEqual(expect.arrayContaining([512, 768]))
      expect(links).toEqual(
        expect.arrayContaining([
          [expect.any(Number), render.id, 0, 2, 0, 'IMAGE'],
          [expect.any(Number), loader.id, 2, 3, 0, 'LOAD3D_CAMERA'],
          [expect.any(Number), loader.id, 0, components.id, 0, 'FILE_3D'],
          [expect.any(Number), components.id, 0, render.id, 0, 'MESH'],
          [
            expect.any(Number),
            loader.id,
            1,
            render.id,
            slot('model_3d_info'),
            'LOAD3D_MODEL_INFO',
          ],
          [
            expect.any(Number),
            loader.id,
            2,
            render.id,
            slot('camera_info'),
            'LOAD3D_CAMERA',
          ],
        ]),
      )
      expect(links).toHaveLength(7)
    })

    test('Converts every Load 3D from the canvas menu and reports the one whose mesh path is used', async ({
      comfyPage,
    }) => {
      await comfyPage.canvasOps.rightClick(640, 620)
      await expect(comfyPage.contextMenu.menuItem('Repair')).toBeVisible()
      await comfyPage.contextMenu.clickMenuEntry(convertAll)

      await expect(
        comfyPage.toast.withText(
          'Converted 1 Load 3D node to Load 3D (Advanced) + Render 3D',
        ),
      ).toBeVisible()
      await expect(
        comfyPage.toast.withText(
          'Left 1 Load 3D node unchanged: uses mesh_path or recording_video, which have no replacement (1)',
        ),
      ).toBeVisible()
      const { nodes } = await comfyPage.workflow.getExportedWorkflow()
      expect(nodes.filter((node) => node.type === 'Load3D')).toMatchObject([
        { id: 4 },
      ])
    })
  },
)
