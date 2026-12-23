import { comfyExpect as expect } from '@e2e/fixtures/ComfyPage'
import {
  PROOF_NODE,
  restartableServerTest as test,
} from '@e2e/fixtures/restartableComfyServer'

test.describe(
  'Node definitions after a ComfyUI restart',
  { tag: ['@canvas', '@node'] },
  () => {
    test('loads a node the restarted server now serves into the open workflow', async ({
      comfyPage,
      server,
    }) => {
      await comfyPage.workflow.loadWorkflow('agent/restart_node_refresh')
      await expect
        .poll(() => server.proofNode())
        .toEqual({
          type: PROOF_NODE,
          hasErrors: true,
          hasStepsWidget: false,
          hasAddedInput: false,
          seed: undefined,
        })

      await test.step('restart ComfyUI with the node pack installed', () =>
        server.restart('installed'))

      await expect
        .poll(() => server.proofNode())
        .toEqual({
          type: PROOF_NODE,
          hasErrors: false,
          hasStepsWidget: true,
          hasAddedInput: false,
          seed: 156680208700286,
        })
    })

    test.describe('with the pack already installed', () => {
      test.use({ initialPack: 'installed' })

      test('picks up an input a pack update adds to an existing node, once per restart', async ({
        comfyPage,
        server,
      }) => {
        await comfyPage.workflow.loadWorkflow('agent/restart_node_refresh')
        await expect
          .poll(() => server.proofNode())
          .toEqual({
            type: PROOF_NODE,
            hasErrors: false,
            hasStepsWidget: true,
            hasAddedInput: false,
            seed: 156680208700286,
          })
        server.resetObjectInfoReads()

        await test.step('a reconnect to the same server does not refresh', async () => {
          server.pack = 'updated'
          await server.reconnect()
          expect(server.objectInfoReads()).toBe(0)
          expect(await server.proofNode()).toMatchObject({
            hasAddedInput: false,
          })
        })

        await test.step('restart ComfyUI with the pack update applied', () =>
          server.restart('updated'))

        await expect
          .poll(() => server.proofNode())
          .toEqual({
            type: PROOF_NODE,
            hasErrors: false,
            hasStepsWidget: true,
            hasAddedInput: true,
            seed: 156680208700286,
          })
        expect(
          server.objectInfoReads(),
          'only the restart reads /object_info, the same-server reconnect does not',
        ).toBe(1)
      })
    })
  },
)
