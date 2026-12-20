import type { InjectionKey, MaybeRefOrGetter } from 'vue'
import { computed, onScopeDispose, reactive, toValue, watch } from 'vue'

import { reportError } from '@comfyorg/telemetry/reportError'

import { isCloud } from '@/platform/distribution/types'
import { useWorkspaceSession } from '@/platform/workspace/ports/workspaceSession'
import { api } from '@/scripts/api'
import type { ComparePair } from '@/workbench/extensions/agent/types/comparePair'
import {
  bindComparePair,
  classifyBeforeFreshness,
  compareFileViewQuery,
} from '@/workbench/extensions/agent/utils/comparePairBinding'
import type { ReplyAsset } from '@/workbench/extensions/agent/utils/replyAssets'

export interface BoundCompare {
  pair: ComparePair
  beforeUrl: string
}

export const AGENT_TURN_COMPARE_PAIRS: InjectionKey<
  MaybeRefOrGetter<readonly ComparePair[]>
> = Symbol('agentTurnComparePairs')

const staleInputs = new Set<string>()
const pendingInputs = new Map<string, Promise<Blob | null>>()
const MAX_FRESHNESS_FAILURE_REPORTS = 3
let freshnessFailureReports = 0

async function readBefore(
  pair: ComparePair,
  key: string,
): Promise<Blob | null> {
  try {
    const response = await api.fetchApi(compareFileViewQuery(pair.before), {
      cache: 'no-store',
    })
    if (!response.ok) return null
    const freshness = classifyBeforeFreshness({
      lastModified: response.headers.get('Last-Modified'),
      jobStartedAt: pair.job_started_at,
    })
    if (freshness === 'stale') staleInputs.add(key)
    if (freshness !== 'fresh') return null
    const image = await response.blob()
    return image.size > 0 ? image : null
  } catch (error) {
    if (freshnessFailureReports < MAX_FRESHNESS_FAILURE_REPORTS) {
      freshnessFailureReports++
      reportError(error, {
        surface: 'agent',
        errorType: 'failure_checking_agent_compare_input_freshness',
        level: 'warning',
      })
    }
    return null
  }
}

function freshnessKey(pair: ComparePair): string {
  return `${compareFileViewQuery(pair.before)}@${pair.job_started_at}`
}

function fetchBefore(pair: ComparePair, key: string): Promise<Blob | null> {
  if (staleInputs.has(key)) return Promise.resolve(null)
  let pending = pendingInputs.get(key)
  if (!pending) {
    pending = readBefore(pair, key).finally(() => pendingInputs.delete(key))
    pendingInputs.set(key, pending)
  }
  return pending
}

export function resetCompareFreshnessCache(): void {
  staleInputs.clear()
  pendingInputs.clear()
  freshnessFailureReports = 0
}

export function useBoundComparePairs(
  assets: MaybeRefOrGetter<readonly ReplyAsset[]>,
  pairs: MaybeRefOrGetter<readonly ComparePair[]>,
) {
  const dismissedUrls = reactive(new Set<string>())
  const candidates = computed(() => {
    const turnPairs = toValue(pairs)
    const out = new Map<string, ComparePair>()
    if (!turnPairs.length) return out
    const workspaceId = new URL(
      api.apiURL('/view'),
      window.location.origin,
    ).searchParams.get('workspace_id')
    const currentWorkspace = workspaceId
      ? useWorkspaceSession().currentWorkspace
      : null
    const allowUnscoped =
      workspaceId === null ||
      (currentWorkspace?.id === workspaceId &&
        currentWorkspace.type === 'personal')
    for (const asset of toValue(assets)) {
      if (dismissedUrls.has(asset.url)) continue
      const pair = bindComparePair(asset, turnPairs, workspaceId, allowUnscoped)
      if (pair) out.set(asset.url, pair)
    }
    return out
  })

  const beforeUrls = reactive(new Map<string, string>())
  let requestedKeys = new Set<string>()
  let disposed = false

  onScopeDispose(() => {
    disposed = true
    for (const url of beforeUrls.values()) URL.revokeObjectURL(url)
  })

  watch(
    candidates,
    (current) => {
      if (isCloud) return
      const active = new Map(
        [...current.values()].map((pair) => [freshnessKey(pair), pair]),
      )
      for (const [key, url] of beforeUrls) {
        if (active.has(key)) continue
        URL.revokeObjectURL(url)
        beforeUrls.delete(key)
      }
      const alreadyRequested = requestedKeys
      requestedKeys = new Set(active.keys())
      for (const [key, pair] of active) {
        if (beforeUrls.has(key) || alreadyRequested.has(key)) continue
        void fetchBefore(pair, key).then((image) => {
          if (disposed || !image || beforeUrls.has(key)) return
          const stillActive = [...candidates.value.values()].some(
            (candidate) => freshnessKey(candidate) === key,
          )
          if (stillActive) beforeUrls.set(key, URL.createObjectURL(image))
        })
      }
    },
    { immediate: true },
  )

  const bound = computed(() => {
    const out = new Map<string, BoundCompare>()
    for (const [url, pair] of candidates.value) {
      const beforeUrl = isCloud
        ? api.apiURL(compareFileViewQuery(pair.before))
        : beforeUrls.get(freshnessKey(pair))
      if (beforeUrl) out.set(url, { pair, beforeUrl })
    }
    return out
  })

  return {
    boundCompareFor: (asset: ReplyAsset): BoundCompare | null =>
      bound.value.get(asset.url) ?? null,
    dismissCompareFor: (asset: ReplyAsset): void => {
      dismissedUrls.add(asset.url)
    },
  }
}
