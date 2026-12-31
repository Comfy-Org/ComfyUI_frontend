import type {
  GetFeaturesResponse,
  GetSessionErrors,
} from '@comfyorg/ingest-types'

import { E2E_FIREBASE_CONFIG } from './fixtures/env'
import { entryPath, expect, test } from './fixtures/test'

const BAD_LINKS = [
  {
    link: 'an unknown product',
    path: '/v1/subscription?product=nope&return_to=comfyui_workspace',
    reason: "That link doesn't say which product sent you here.",
  },
  {
    link: 'a return target outside the registry',
    path: '/v1/subscription?product=comfyui&return_to=elsewhere',
    reason: "That link doesn't name a place we can send you back to.",
  },
  {
    link: 'an intent that does not exist',
    path: '/v1/refunds?product=comfyui&return_to=comfyui_workspace',
    reason: "That link asks for a billing page that doesn't exist.",
  },
]

for (const { link, path, reason } of BAD_LINKS) {
  test(`explains ${link} instead of redirecting`, async ({ page }) => {
    await page.goto(path)

    await expect(
      page.getByRole('heading', { name: "We couldn't open that billing page" }),
    ).toBeVisible()
    await expect(page.getByText(reason)).toBeVisible()
    // Explaining the failure is only half of not redirecting: the misdirected
    // link has to stay legible. These visitors are signed out, so the guard
    // sends them to sign-in and carries the link in `returnTo`; a signed-in one
    // stays put. Either way the URL still names the link that failed, and a
    // bounce to another billing surface would lose it.
    const landed = new URL(page.url())
    const shown =
      landed.pathname === '/sign-in'
        ? landed.searchParams.get('returnTo')
        : landed.pathname + landed.search
    expect(shown).toBe(path)
  })
}

test('[SO6] a signed-out visitor sees the malformed link error instead of sign-in', async ({
  page,
  cloud,
}) => {
  cloud.reply('GET', '/features', () => ({
    body: {
      firebase_config: E2E_FIREBASE_CONFIG,
      web_session_probe: true,
      unified_web_session: true,
    } satisfies GetFeaturesResponse,
  }))
  cloud.reply('GET', '/auth/session', () => ({
    status: 401,
    body: {
      code: 'no_session',
      message: 'No session',
    } satisfies GetSessionErrors[401],
  }))

  const signIn = page.getByRole('heading', { name: 'Sign in to your account' })
  const session = page.waitForResponse('**/api/auth/session')
  await page.goto(entryPath('subscription', { workspace: 'ws_1' }))
  expect((await session).status()).toBe(401)
  await expect(signIn).toBeVisible()

  await page.goto(entryPath('subscription', { workspace: 'ws/1' }))

  await expect(
    page.getByRole('heading', { name: "We couldn't open that billing page" }),
  ).toBeVisible()
  await expect(
    page.getByText("That link names a workspace we can't read."),
  ).toBeVisible()
  await expect(signIn).toHaveCount(0)
})

test('sends a pricing link back to the host, where plans are chosen', async ({
  page,
}) => {
  await page.goto('/v1/pricing?product=comfyui&return_to=comfyui_workspace')

  await expect(page).toHaveURL('https://testcloud.comfy.org/')
  await expect(page.getByRole('heading', { name: 'Host app' })).toBeVisible()
})

test('sends a platform pricing link back to the test platform', async ({
  page,
}) => {
  await page.route('https://testplatform.comfy.org/', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><title>Platform</title><h1>Platform</h1>',
    }),
  )

  await page.goto('/v1/pricing?product=platform&return_to=platform_account')

  await expect(page).toHaveURL('https://testplatform.comfy.org/')
  await expect(page.getByRole('heading', { name: 'Platform' })).toBeVisible()
})
