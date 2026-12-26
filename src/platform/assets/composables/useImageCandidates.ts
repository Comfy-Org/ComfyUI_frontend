import type { MaybeRefOrGetter } from 'vue'
import { computed, ref, toValue, watch } from 'vue'

import type { LocalJxlImageCandidates } from '@/platform/assets/utils/assetUrlUtil'
import { parseUrl } from '@/utils/urlSafety'

export function useImageCandidates(
  input: MaybeRefOrGetter<LocalJxlImageCandidates | undefined>,
) {
  const candidates = computed(() => {
    const unique = new Map<string, string>()
    for (const src of toValue(input)?.urls ?? []) {
      if (!src) continue
      const url = parseUrl(src, location.href)?.href ?? src
      if (!unique.has(url)) unique.set(url, src)
    }
    return [...unique].map(([url, src]) => ({ url, src }))
  })
  const failed = ref(new Set<string>())
  const generation = ref(0)
  const identity = computed(() => toValue(input)?.identity)
  const signature = computed(() => JSON.stringify(candidates.value))
  watch(
    [identity, signature],
    ([id], [previousId]) => {
      generation.value++
      // Retain failures only for the same asset's still-present candidates.
      failed.value =
        id === previousId
          ? new Set(
              candidates.value
                .filter(({ url }) => failed.value.has(url))
                .map(({ url }) => url),
            )
          : new Set()
    },
    { flush: 'sync' },
  )
  const attempt = computed(() => {
    const candidate = candidates.value.find(({ url }) => !failed.value.has(url))
    return (
      candidate && {
        ...candidate,
        key: `${generation.value}:${failed.value.size}`,
      }
    )
  })
  function fail(key: string) {
    const current = attempt.value
    if (current?.key === key) failed.value.add(current.url)
  }
  function currentImage(event: Event): HTMLImageElement | undefined {
    const image = event.currentTarget
    if (
      image instanceof HTMLImageElement &&
      image.isConnected &&
      image.dataset.candidateKey === attempt.value?.key
    )
      return image
  }
  function onError(event: Event) {
    const key = currentImage(event)?.dataset.candidateKey
    if (key !== undefined) fail(key)
  }

  return { attempt, fail, currentImage, onError }
}
