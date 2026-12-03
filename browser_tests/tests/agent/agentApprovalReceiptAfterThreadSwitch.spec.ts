import { expect } from '@playwright/test'

import {
  APPROVAL_RUN_OPTION_ID,
  RUN_APPROVAL_EVENT,
  agentTurnLockTest as test
} from '@e2e/fixtures/agentTurnLockFixture'
import { TestIds } from '@e2e/fixtures/selectors'

// https://github.com/Comfy-Org/ComfyUI_frontend/pull/24733#discussion_r4781334152
//
// The user approves a run, then opens another chat before the answer request
// returns. The receipt confirms the answer arrived but does not name the
// committed selection, and the card is no longer on screen, so the panel
// retires it at once with no grace timer. Nothing may stay waiting on a
// resolution that no timer will ever expire: a later connection drop must not
// warn that an already-settled answer could not be confirmed.
test.describe.configure({ timeout: 120_000 })
test.use({ connectWebSocketToServer: false })

test.describe(
  'Agent approval receipt that lands after a thread switch',
  { tag: ['@cloud', '@ui'] },
  () => {
    const PROMPT = 'build an img2img workflow and run it'

    test.beforeEach(async ({ page, turnLock }) => {
      // Panel notices surface through the error overlay, which the agent
      // fixture boots with disabled.
      await page.evaluate(() =>
        window.app!.extensionManager.setting.set(
          'Comfy.RightSidePanel.ShowErrorsTab',
          true
        )
      )
      await turnLock.openOnBlankWorkflow()
      await turnLock.startTurn(PROMPT)
    })

    test('does not warn about the settled answer when the connection later drops', async ({
      page,
      turnLock
    }) => {
      // The overlay groups an Agent notice with the tab's other issues, so
      // its copy is not specific; its opening at all is the outcome.
      const errorOverlay = page.getByTestId(TestIds.dialogs.errorOverlay)

      await test.step('approve the run while the answer request is held', async () => {
        turnLock.push(await turnLock.liveSocket(), RUN_APPROVAL_EVENT)
        await expect(turnLock.approvalCard).toBeVisible()
        turnLock.holdNextAnswer({ statusOnly: true })
        await turnLock.runApprovalButton.click()
        await expect
          .poll(() => turnLock.answeredAsks())
          .toEqual([APPROVAL_RUN_OPTION_ID])
      })

      await test.step('open another chat, then let the status-only receipt land', async () => {
        await turnLock.selectHistoryThread('Earlier workflow')
        await expect(errorOverlay).toBeHidden()
        const receipt = page.waitForResponse((response) =>
          new URL(response.url()).pathname.endsWith('/answer')
        )
        turnLock.releaseHeldAnswer()
        expect((await receipt).status()).toBe(200)
      })

      await test.step('a later connection drop raises no unconfirmed-answer warning', async () => {
        await turnLock.dropSocket()
        // The drop handler runs synchronously on close, before the reconnect
        // above resolves; give the panel two frames to render any notice.
        await page.evaluate(
          () =>
            new Promise<void>((resolve) =>
              requestAnimationFrame(() =>
                requestAnimationFrame(() => resolve())
              )
            )
        )
        await expect(turnLock.userBubbles).toHaveText([
          'show my earlier workflow'
        ])
        await expect(errorOverlay).toBeHidden()
      })
    })
  }
)
