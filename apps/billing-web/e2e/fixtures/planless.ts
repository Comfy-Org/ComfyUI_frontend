import type { Page } from '@playwright/test'

import { PLATFORM_ORIGIN } from './env'
import { entryPath, expect } from './test'

export async function expectPlanlessLinkToLeaveFor(
  tab: Page,
  link: Record<string, string>,
  destination: string,
): Promise<void> {
  const shown: string[] = []
  const mints: string[] = []
  tab.on('framenavigated', (frame) => {
    if (frame === tab.mainFrame()) shown.push(new URL(frame.url()).pathname)
  })
  tab.on('request', (request) => {
    if (new URL(request.url()).pathname === '/api/auth/token')
      mints.push(request.url())
  })

  await tab.goto(entryPath('checkout', link))

  await expect(tab).toHaveURL(destination)
  await expect(tab.getByRole('heading', { name: 'Host app' })).toBeVisible()
  expect(shown).not.toContain('/sign-in')
  expect(mints, 'a link that goes back mints no session').toEqual([])
}

export async function expectStraightToPlatformPlans(
  tab: Page,
  workspace: string,
): Promise<void> {
  await expectPlanlessLinkToLeaveFor(
    tab,
    { workspace },
    `${PLATFORM_ORIGIN}/settings/billing/plans?workspace=${workspace}`,
  )
}
