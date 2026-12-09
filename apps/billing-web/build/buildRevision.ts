import { execFileSync } from 'node:child_process'
import type { Plugin } from 'vite'

/**
 * `<meta name="comfy-build-sha" content="<40-hex>">` in index.html names the
 * commit the hosted build was made from. Deployment tooling (Glary) reads it
 * from the public host, so it is the checkout's own HEAD only: never an
 * environment override and never a value shown when git cannot answer.
 */
export const BUILD_REVISION_META = 'comfy-build-sha'

const FULL_SHA = /^[0-9a-f]{40}$/

type Run = (command: string, args: readonly string[]) => string

const git: Run = (command, args) =>
  execFileSync(command, args, { timeout: 5000, windowsHide: true }).toString()

/** The checkout's full HEAD commit, or null when git cannot answer one. */
export function checkoutRevision(run: Run = git): string | null {
  let output: string
  try {
    output = run('git', ['rev-parse', 'HEAD']).trim()
  } catch {
    return null
  }
  return FULL_SHA.test(output) ? output : null
}

/** Adds the build revision marker to index.html; nothing without a revision. */
export function buildRevisionPlugin(revision: string | null): Plugin {
  return {
    name: 'billing-web-build-revision',
    transformIndexHtml: () =>
      revision === null
        ? []
        : [
            {
              tag: 'meta',
              attrs: { name: BUILD_REVISION_META, content: revision },
              injectTo: 'head'
            }
          ]
  }
}
