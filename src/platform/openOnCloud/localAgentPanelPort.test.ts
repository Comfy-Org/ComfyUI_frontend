import { describe, expect, it, vi } from 'vitest'
import { ref, shallowRef } from 'vue'

import type { LocalAgentPanelPort } from './localAgentPanelPort'
import { deferredLocalAgentPanelPort } from './localAgentPanelPort'

describe('deferredLocalAgentPanelPort', () => {
  it('offers no agent until the source has a port, then forwards to it', async () => {
    const source = shallowRef<LocalAgentPanelPort>()
    const port = deferredLocalAgentPanelPort(() => source.value)

    expect(port.enabled.value).toBe(false)
    await expect(port.open('prompt', () => true)).resolves.toBe(false)

    const open = vi.fn<LocalAgentPanelPort['open']>(async () => true)
    source.value = { enabled: ref(true), isOpening: ref(true), open }

    expect([port.enabled.value, port.isOpening.value]).toEqual([true, true])
    const isStillWanted = () => true
    await expect(port.open('prompt', isStillWanted)).resolves.toBe(true)
    expect(open).toHaveBeenCalledExactlyOnceWith('prompt', isStillWanted)
  })
})
