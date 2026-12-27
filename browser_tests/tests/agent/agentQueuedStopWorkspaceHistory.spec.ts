import type { OldPage } from '@e2e/fixtures/utils/agentQueuedStopWorkspace'
import {
  HELD_ON_OLD_PAGE,
  HELD_RELOAD_MS,
  QUEUED_PROMPT,
  RUNNING_PROMPT,
  STALE_STREAMING_TEXT,
  answerHistoryComplete,
  contents,
  expectNothingReachedTeam,
  mockServer,
  nextFrames,
  probeOldPage,
  queueBehindRunningTurn,
  remountPanel,
  rows,
  stopWithDelayedHistory,
  switchToTeam,
  tags,
} from '@e2e/fixtures/utils/agentQueuedStopWorkspace'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { agentWorkspaceSwitcherTest as test } from '@e2e/tests/agent/agentWorkspaceSwitchFixture'
import { expect } from '@playwright/test'

test.describe('Agent queued prompt: Stop 202, late history, workspace switch', () => {
  test.setTimeout(180_000)

  test(
    'control: without a switch the late answer sends the queued prompt once',
    tags,
    async ({ agentIdentityReads: _reads, agentPanel, page }) => {
      const rig = await mockServer(page, agentPanel)
      await stopWithDelayedHistory(rig)
      expect(await answerHistoryComplete(rig)).toBeGreaterThan(0)
      await expect
        .poll(() => contents(rig), { timeout: HELD_RELOAD_MS })
        .toEqual([RUNNING_PROMPT, QUEUED_PROMPT])
      await expect(rig.queue).toHaveCount(0)
    },
  )

  test(
    'the late answer lands on the old page mid-switch and the old queue is not posted',
    {
      ...tags,
      annotation: [
        tags.annotation,
        {
          type: 'source',
          description:
            'https://github.com/Comfy-Org/ComfyUI_frontend/pull/26089#discussion_r5060918773',
        },
      ],
    },
    async ({ agentIdentityReads: _reads, agentPanel, page }) => {
      const rig = await mockServer(page, agentPanel)
      await stopWithDelayedHistory(rig)
      let answeredMidSwitch = 0
      let oldPage: OldPage | undefined
      const readOldPage = await probeOldPage(rig)
      await switchToTeam(rig, async () => {
        answeredMidSwitch = await answerHistoryComplete(rig)
        await new Promise((resolve) => setTimeout(resolve, HELD_RELOAD_MS))
        oldPage = readOldPage()
      })
      expect(answeredMidSwitch).toBeGreaterThan(0)
      expect(oldPage).toEqual(HELD_ON_OLD_PAGE)
      await expectNothingReachedTeam(rig)
    },
  )

  test(
    'the late answer after the switch reaches nothing and Team stays empty',
    tags,
    async ({ agentIdentityReads: _reads, agentPanel, page }) => {
      const rig = await mockServer(page, agentPanel)
      await stopWithDelayedHistory(rig)
      await switchToTeam(rig, async () => {})
      await answerHistoryComplete(rig)
      await expectNothingReachedTeam(rig)
    },
  )

  test(
    'a remount read answered mid-switch does not install its transcript or release the hold',
    {
      ...tags,
      annotation: [
        tags.annotation,
        {
          type: 'source',
          description:
            'https://github.com/Comfy-Org/ComfyUI_frontend/pull/26089#discussion_r5060918776',
        },
      ],
    },
    async ({ agentIdentityReads: _reads, agentPanel, page }) => {
      const rig = await mockServer(page, agentPanel)
      await queueBehindRunningTurn(rig)
      rig.state.parking = true
      await remountPanel(page)
      await expect.poll(() => rig.parked.length).toBeGreaterThanOrEqual(1)
      await nextFrames(page)
      await expect(rig.queue).toContainText(QUEUED_PROMPT)
      await expect(agentPanel.stopButton).toBeVisible()

      let answeredMidSwitch = 0
      let oldPage: OldPage | undefined
      const readOldPage = await probeOldPage(rig)
      await switchToTeam(rig, async () => {
        rig.state.parking = false
        const answered = rig.parked.splice(0)
        answeredMidSwitch = answered.length
        await Promise.all(
          answered.map((route) =>
            route
              .fulfill(jsonRoute(rows(false, STALE_STREAMING_TEXT)))
              .catch(() => {}),
          ),
        )
        await new Promise((resolve) => setTimeout(resolve, HELD_RELOAD_MS))
        oldPage = readOldPage()
      })
      expect(answeredMidSwitch).toBeGreaterThan(0)
      expect(oldPage).toEqual(HELD_ON_OLD_PAGE)
      await expectNothingReachedTeam(rig)
    },
  )
})
