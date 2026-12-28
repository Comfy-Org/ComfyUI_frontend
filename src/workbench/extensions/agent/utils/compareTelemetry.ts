import { safeSessionStorage } from '@comfyorg/shared-frontend-utils/safeStorage'
import { useTelemetry } from '@comfyorg/telemetry'
import type { AgentCompareMetadata } from '@comfyorg/telemetry/types'

import { isCloud } from '@/platform/distribution/types'
import type { ComparePair } from '@/workbench/extensions/agent/types/comparePair'

const captured = new Set<string>()

export function trackCompareTile(
  pair: ComparePair,
  action: 'shown' | 'dragged',
): void {
  if (!isCloud) return
  const telemetry = useTelemetry()
  if (!telemetry) return

  const { node_id, filename, subfolder, type } = pair.after
  const key = `agent-compare:${JSON.stringify([
    action,
    pair.job_id,
    node_id,
    filename,
    subfolder,
    type,
  ])}`
  if (captured.has(key)) return
  captured.add(key)
  if (safeSessionStorage.getItem(key)) return
  safeSessionStorage.setItem(key, '1')

  const metadata: AgentCompareMetadata = { kind: pair.kind, surface: 'chat' }
  if (action === 'shown') telemetry.trackAgentCompareShown(metadata)
  else telemetry.trackAgentCompareDragged(metadata)
}

export function trackCompareInspection(
  pair: ComparePair,
  maxZoom: number,
): void {
  if (!isCloud) return
  useTelemetry()?.trackAgentCompareInspected({
    kind: pair.kind,
    surface: 'chat',
    max_zoom_bucket: maxZoom > 4 ? '>4' : maxZoom > 1 ? '2-4' : '1',
  })
}
