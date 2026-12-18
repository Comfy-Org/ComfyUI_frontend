import type { ServedPack } from '@/platform/nodeApi/shared/versionHost'

export const FIXTURE_PACK_FOLDER = 'node-api-fixture-pack'
export const FIXTURE_PACK_ID = 'comfy-node-api-fixture'
export const FIXTURE_PACK_MODULES = [
  `/extensions/${FIXTURE_PACK_FOLDER}/main.js`,
  `/extensions/${FIXTURE_PACK_FOLDER}/lib/second.js`
] as const
export const FIXTURE_PACK_RECORDS: ServedPack[] = [
  { segment: FIXTURE_PACK_FOLDER, id: FIXTURE_PACK_ID, version: '1.0.0' }
]

/** Each plain module of the fixture pack: it takes its context and appends it, with its own path, to `window.__nodeApiFixtureContexts`. */
export const FIXTURE_PACK_MODULE_SOURCE = `
import { comfy } from '/comfy/api/v4.js'

const ctx = comfy.registerPack(import.meta)
window.__nodeApiFixtureContexts ??= []
window.__nodeApiFixtureContexts.push({
  module: new URL(import.meta.url).pathname,
  isInteracting: comfy.isInteracting,
  ctx
})
`
