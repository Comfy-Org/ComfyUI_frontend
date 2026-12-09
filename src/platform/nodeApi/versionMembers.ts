import { reportError } from '@comfyorg/telemetry/reportError'

import type { ApiVersion, Comfy } from '@/platform/extApi/types'

import { invalidArgumentText } from './shared/invalidArgument'

const SPELLING = /^v?(\d+)\.(\d+)\.(\d+)$/

type VersionMembers = Pick<
  Comfy,
  'getApiVersion' | 'isApiVersionAtLeast' | 'hasFeature'
>

/** The version members of one served version: its version, a comparison with it, and its additive features. */
export function versionMembers(
  version: ApiVersion,
  features: ReadonlyMap<string, ApiVersion>
): VersionMembers {
  const reported = new Set<string>()

  function refuse(text: unknown): undefined {
    const message = invalidArgumentText(
      'isApiVersionAtLeast',
      "a version written as 'v4.0.0' or '4.0.0'",
      text
    )
    if (reported.has(message)) return undefined
    reported.add(message)
    reportError(new Error(message), {
      errorType: 'failure_comparing_node_api_version',
      surface: 'platform',
      level: 'warning',
      sentryMode: 'never'
    })
    return undefined
  }

  return {
    getApiVersion() {
      return version
    },
    isApiVersionAtLeast(text) {
      const parts = typeof text === 'string' ? SPELLING.exec(text) : null
      if (!parts) return refuse(text)
      const wanted = parts.slice(1).map(Number)
      const differs = version.findIndex((part, index) => part !== wanted[index])
      return differs === -1 || version[differs] > wanted[differs]
    },
    hasFeature(name) {
      return features.has(name)
    }
  }
}
