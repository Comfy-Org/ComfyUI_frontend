import { reportError } from '@comfyorg/telemetry/reportError'
import { describe, expect, it, vi } from 'vitest'
import { toValue } from 'vue'

import { useAssetsQuery } from '@/platform/assets/composables/useAssetsQuery'
import { useQueueStore } from '@/platform/queue/stores/queueStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { api } from '@/scripts/api'

vi.mock(import('@comfyorg/telemetry/reportError'), () => ({
  reportError: vi.fn()
}))

const abortError = () =>
  new DOMException('The selected project changed', 'AbortError')

describe('project switch AbortError handling', () => {
  it('keeps workflowStore.syncWorkflows silent on AbortError', async () => {
    vi.spyOn(api, 'listUserDataFullInfo').mockRejectedValue(abortError())

    const workflowStore = useWorkflowStore()
    await workflowStore.syncWorkflows()

    expect(reportError).not.toHaveBeenCalled()
  })

  it('keeps queueStore.update silent on AbortError', async () => {
    vi.spyOn(api, 'getQueue').mockRejectedValue(abortError())
    vi.spyOn(api, 'getHistory').mockRejectedValue(abortError())

    const queueStore = useQueueStore()
    await queueStore.update()

    expect(console.error).not.toHaveBeenCalled()
  })

  it('keeps useAssetsQuery silent and avoids backoff on AbortError', async () => {
    vi.spyOn(api, 'fetchApi').mockRejectedValueOnce(abortError())

    const list = useAssetsQuery({ tags_any: ['input', 'abort-test'] })
    await vi.waitFor(() => {
      expect(api.fetchApi).toHaveBeenCalledOnce()
    })

    expect(console.error).not.toHaveBeenCalled()
    expect(toValue(list.hasMore)).toBe(true)
  })
})
