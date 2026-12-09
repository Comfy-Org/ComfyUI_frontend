import { until } from '@vueuse/core'

import { api } from '@/scripts/api'

async function settledFlag(name: string): Promise<unknown> {
  await until(api.serverFeatureFlagsSettled).toBe(true)
  return api.getServerFeature(name)
}

/** The node API version the backend serves, from its `node_api.v4` feature flag; `undefined` on a ComfyUI without one. */
export async function backendNodeApiVersion(): Promise<string | undefined> {
  const version = await settledFlag('node_api.v4')
  return typeof version === 'string' && /^\d+\.\d+\.\d+$/.test(version)
    ? version
    : undefined
}

/** Whether the backend lists `name` in its `node_api.v4_features` feature flag; a missing list is empty. */
export async function backendHasNodeApiFeature(name: string): Promise<boolean> {
  const features = await settledFlag('node_api.v4_features')
  return Array.isArray(features) && features.includes(name)
}
