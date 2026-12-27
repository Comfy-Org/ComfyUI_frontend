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

/** A loopback origin the policy does not list, counting the requests it gets. */
async function unlistedOrigin() {
  let hits = 0
  const server = createServer((_request, response) => {
    hits += 1
    response.end()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return {
    origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    hits: () => hits,
    close: () => server.close(),
  }
}

/** Fetches `target` from a page of `context` on the listed `origin`. */
async function fetchFrom(
  context: BrowserContext,
  origin: string,
  target: string,
) {
  const page = await context.newPage()
  await page.goto(origin)
  await page.evaluate(
    (url) => fetch(url, { mode: 'no-cors' }).catch(() => undefined),
    target,
  )
}

// https://github.com/Comfy-Org/ComfyUI_frontend/pull/26043#discussion_r5062429259
// A peer or reopened tab opened with `browser.newContext()` sends requests
// the policy never sees; one from `newIsolatedContext()` is blocked and
// reported like the primary context's.
test('an isolated peer context blocks and reports an unlisted request', async ({
  browser,
  newIsolatedContext,
  networkPolicy,
  workerOrigin,
}) => {
  const unlisted = await unlistedOrigin()
  try {
    const raw = await browser.newContext()
    try {
      await fetchFrom(raw, workerOrigin, `${unlisted.origin}/raw`)
    } finally {
      await raw.close()
    }
    expect(unlisted.hits()).toBe(1)
    expect([...networkPolicy.unexpected]).toEqual([])

    await fetchFrom(
      await newIsolatedContext(),
      workerOrigin,
      `${unlisted.origin}/peer`,
    )
    expect(unlisted.hits()).toBe(1)
    expect([...networkPolicy.unexpected]).toEqual([
      `GET ${unlisted.origin}/peer`,
    ])
    // The block was the expectation; the fixture fails on anything left.
    networkPolicy.unexpected.clear()
  } finally {
    unlisted.close()
  }
})
