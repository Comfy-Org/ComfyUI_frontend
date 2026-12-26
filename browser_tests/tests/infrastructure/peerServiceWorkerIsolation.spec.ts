import { once } from 'node:events'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'

import { networkIsolationFixture } from '@e2e/fixtures/networkIsolationFixture'
import type { BrowserContext } from '@playwright/test'
import { expect } from '@playwright/test'

/** A same-origin page and worker script on an OS-assigned loopback port. */
const test = networkIsolationFixture.extend<{ workerOrigin: string }>({
  workerOrigin: async ({ networkPolicy }, use) => {
    const server = createServer((request, response) => {
      const worker = request.url === '/sw.js'
      response.writeHead(200, {
        'Content-Type': worker ? 'application/javascript' : 'text/html',
      })
      response.end(
        worker
          ? 'self.addEventListener("install", () => self.skipWaiting())'
          : '<title>Synthetic peer</title>',
      )
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    networkPolicy.origins.add(origin)
    await use(origin)
    server.close()
  },
})

/** Registers a worker, reloads, and returns the scopes the context kept. */
async function keptScopes(context: BrowserContext, origin: string) {
  const page = await context.newPage()
  await page.goto(origin)
  await page.evaluate(async () => {
    await navigator.serviceWorker.register('/sw.js')
  })
  await page.reload()
  return page.evaluate(async () =>
    (await navigator.serviceWorker.getRegistrations()).map(
      (registration) => registration.scope,
    ),
  )
}

// https://github.com/Comfy-Org/ComfyUI_frontend/pull/26043#discussion_r5062723071
// A peer or reopened tab must not keep a service worker, even when the
// primary context of the same test opts into one.
for (const { serviceWorkers, primary } of [
  { serviceWorkers: 'block', primary: (_origin: string) => [] },
  { serviceWorkers: 'allow', primary: (origin: string) => [`${origin}/`] },
] as const) {
  test.describe(`with primary service workers ${serviceWorkers}`, () => {
    test.use({ serviceWorkers })

    test('an isolated peer context cannot keep a service worker', async ({
      context,
      newIsolatedContext,
      workerOrigin,
    }) => {
      expect(await keptScopes(context, workerOrigin)).toEqual(
        primary(workerOrigin),
      )
      expect(
        await keptScopes(await newIsolatedContext(), workerOrigin),
      ).toEqual([])
    })
  })
}
