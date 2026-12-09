// @vitest-environment node
import { execFileSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { afterEach, describe, expect, it, vi } from 'vitest'

const appRoot = fileURLToPath(new URL('..', import.meta.url))
const checkoutHead = execFileSync('git', ['rev-parse', 'HEAD'], {
  cwd: appRoot
})
  .toString()
  .trim()

let server: Awaited<ReturnType<typeof createServer>> | undefined

afterEach(async () => {
  await server?.close()
  server = undefined
})

describe('billing-web vite config', () => {
  it('writes the checkout HEAD into index.html, ignoring FRONTEND_COMMIT_HASH', async () => {
    const override = 'f'.repeat(40)
    expect(checkoutHead).not.toBe(override)
    vi.stubEnv('FRONTEND_COMMIT_HASH', override)

    server = await createServer({
      root: appRoot,
      configFile: fileURLToPath(new URL('../vite.config.ts', import.meta.url)),
      logLevel: 'silent',
      server: { middlewareMode: true, hmr: false, ws: false, watch: null }
    })
    const html = await server.transformIndexHtml(
      '/index.html',
      await readFile(`${appRoot}/index.html`, 'utf8')
    )

    expect(html.match(/<meta name="comfy-build-sha"[^>]*>/g)).toEqual([
      `<meta name="comfy-build-sha" content="${checkoutHead}">`
    ])
  })
})
