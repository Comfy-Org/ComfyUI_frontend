import { useTelemetry } from '@comfyorg/telemetry'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, shallowRef } from 'vue'

import { defaultPushedMessageDeps } from './pushedMessageGate'
import { createTabLocalLocks } from './pushedSlot'
import { gateWhatsNewDelivery, whatsNewMessageId } from './whatsNewDelivery'

vi.mock(import('@comfyorg/telemetry'))

describe('defaultPushedMessageDeps', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    localStorage.clear()
  })

  it('sends shown, then the ending, to telemetry', async () => {
    const wanted = shallowRef<string | null>('1.2.3')
    const delivery = gateWhatsNewDelivery(wanted, {
      ...defaultPushedMessageDeps(),
      locks: createTabLocalLocks(),
    })
    await vi.advanceTimersByTimeAsync(0)
    await nextTick()

    delivery.confirmShown()
    delivery.dismiss()

    expect(
      vi.mocked(useTelemetry)()?.trackMessageLifecycleRecorded,
    ).toHaveBeenCalledTimes(2)
    expect(
      vi.mocked(useTelemetry)()?.trackMessageLifecycleRecorded,
    ).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        message_id: whatsNewMessageId('1.2.3'),
        kind: 'shown',
      }),
    )
    expect(
      vi.mocked(useTelemetry)()?.trackMessageLifecycleRecorded,
    ).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        message_id: whatsNewMessageId('1.2.3'),
        kind: 'dismissed',
      }),
    )
    delivery.stop()
  })
})
