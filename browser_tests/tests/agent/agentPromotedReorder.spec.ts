import { expect } from '@playwright/test'

import { promotedReorderTest as test } from '@e2e/fixtures/agentPromotedReorderFixture'

test.describe(
  'Remote values on a root subgraph',
  {
    tag: ['@cloud', '@agent', '@subgraph', '@widget', '@vue-nodes'],
    annotation: {
      type: 'source',
      description: 'https://github.com/Comfy-Org/ComfyUI_frontend/pull/25583',
    },
  },
  () => {
    test('seed and steps keep their values with reordered inputs', async ({
      promotedInputs,
    }) => {
      const { seed, steps, labels, sendRemoteValues } = promotedInputs
      await promotedInputs.reorder()
      await expect(labels).toHaveText(['steps', 'seed'])

      await sendRemoteValues()
      await expect.soft(seed).toHaveValue('42')
      await expect.soft(steps).toHaveValue('35')

      await expect(labels).toHaveText(['steps', 'seed'])
      await expect(labels.first()).toBeVisible()
      await expect(labels.last()).toBeVisible()
    })

    test('seed and steps keep their values with unchanged inputs', async ({
      promotedInputs,
    }) => {
      const { seed, steps, labels, sendRemoteValues } = promotedInputs

      await sendRemoteValues()
      await expect.soft(seed).toHaveValue('42')
      await expect.soft(steps).toHaveValue('35')

      await expect(labels).toHaveText(['seed', 'steps'])
      await expect(labels.first()).toBeVisible()
      await expect(labels.last()).toBeVisible()
    })
  },
)
