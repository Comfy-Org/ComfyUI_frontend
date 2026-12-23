import { computed, shallowRef } from 'vue'

import type {
  RunCapacity,
  WaitReason,
} from '@/platform/queue/components/capacity/runCapacity'

const capacity = shallowRef<RunCapacity | null>(null)

/** Drives the stub from a story; null is what production reports today. */
export function setMockRunCapacity(next: RunCapacity | null) {
  capacity.value = next
}

/** Storybook mock for `useRunCapacity`, whose limit only Cloud can report. */
export function useRunCapacity() {
  return computed(() => capacity.value)
}

export function useWaitReasons() {
  return computed<ReadonlyMap<string, WaitReason>>(() => new Map())
}
