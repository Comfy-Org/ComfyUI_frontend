import type { InjectionKey, MaybeRefOrGetter } from 'vue'
import { computed, ref, toValue, watch } from 'vue'

import { isCloud } from '@/platform/distribution/types'
import { api } from '@/scripts/api'
import type { ComparePair } from '@/workbench/extensions/agent/types/comparePair'
import {
  bindComparePair,
  compareFileViewQuery,
  isBeforeFresh
} from '@/workbench/extensions/agent/utils/comparePairBinding'
import type { ReplyAsset } from '@/workbench/extensions/agent/utils/replyAssets'

export interface BoundCompare {
  pair: ComparePair
  beforeUrl: string
}

/**
 * The compare pairs of the assistant turn a reply belongs to. Provided by the
 * turn's renderer, read by `ReplyAssetGroup`.
 */
export const AGENT_TURN_COMPARE_PAIRS: InjectionKey<
  MaybeRefOrGetter<readonly ComparePair[]>
> = Symbol('agentTurnComparePairs')

/*
 * Shares one HEAD between concurrent askers. Only a stale answer is kept: a
 * file never gets older, while a fresh file can be overwritten and a failed
 * request can succeed later, so both are asked again on the next mount.
 */
const freshnessChecks = new Map<string, Promise<boolean>>()

async function readBeforeFreshness(
  pair: ComparePair
): Promise<'fresh' | 'stale' | 'unknown'> {
  try {
    const response = await api.fetchApi(compareFileViewQuery(pair.before), {
      method: 'HEAD'
    })
    if (!response.ok) return 'unknown'
    const fresh = isBeforeFresh({
      isCloud: false,
      lastModified: response.headers.get('Last-Modified'),
      jobStartedAt: pair.job_started_at
    })
    return fresh ? 'fresh' : 'stale'
  } catch {
    return 'unknown'
  }
}

function freshnessKey(pair: ComparePair): string {
  return `${compareFileViewQuery(pair.before)}@${pair.job_started_at}`
}

function checkFreshness(pair: ComparePair): Promise<boolean> {
  const key = freshnessKey(pair)
  let check = freshnessChecks.get(key)
  if (!check) {
    check = readBeforeFreshness(pair).then((verdict) => {
      if (verdict !== 'stale') freshnessChecks.delete(key)
      return verdict === 'fresh'
    })
    freshnessChecks.set(key, check)
  }
  return check
}

/** Test seam: forget cached Local freshness answers. */
export function resetCompareFreshnessCache(): void {
  freshnessChecks.clear()
}

/**
 * Binds each reply image to its turn's compare pair and, on Local, holds the
 * pair back until its Before passes the freshness check. Until then, and on
 * any doubt, the asset has no binding and renders as a plain tile.
 */
export function useBoundComparePairs(
  assets: MaybeRefOrGetter<readonly ReplyAsset[]>,
  pairs: MaybeRefOrGetter<readonly ComparePair[]>
) {
  const candidates = computed(() => {
    const turnPairs = toValue(pairs)
    const out = new Map<string, ComparePair>()
    if (!turnPairs.length) return out
    for (const asset of toValue(assets)) {
      const pair = bindComparePair(asset, turnPairs)
      if (pair) out.set(asset.url, pair)
    }
    return out
  })

  const fresh = ref(new Set<string>())

  watch(
    candidates,
    (current) => {
      if (isCloud) return
      for (const pair of current.values()) {
        const key = freshnessKey(pair)
        if (fresh.value.has(key)) continue
        void checkFreshness(pair).then((ok) => {
          if (ok) fresh.value = new Set(fresh.value).add(key)
        })
      }
    },
    { immediate: true }
  )

  const bound = computed(() => {
    const out = new Map<string, BoundCompare>()
    for (const [url, pair] of candidates.value) {
      if (!isCloud && !fresh.value.has(freshnessKey(pair))) continue
      out.set(url, {
        pair,
        beforeUrl: api.apiURL(compareFileViewQuery(pair.before))
      })
    }
    return out
  })

  return {
    boundCompareFor: (asset: ReplyAsset): BoundCompare | null =>
      bound.value.get(asset.url) ?? null
  }
}
