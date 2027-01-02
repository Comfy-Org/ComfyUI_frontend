import { setTelemetryRegistry, useTelemetry } from '@comfyorg/telemetry'
import { TelemetryEvents } from '@comfyorg/telemetry/types'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { useRemoteConfigStore } from '@/platform/remoteConfig/remoteConfigStore'
import { initHostTelemetry } from '@/platform/telemetry/initHostTelemetry'

describe('initHostTelemetry', () => {
  afterEach(() => {
    setTelemetryRegistry(null)
    delete window.__comfyDesktop2
  })

  it('leaves the registry untouched when enable_telemetry is on but the host Telemetry bridge is absent', () => {
    useRemoteConfigStore().acceptConfig({ enable_telemetry: true }, false)

    initHostTelemetry()

    expect(useTelemetry()).toBeNull()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('leaves the registry untouched when enable_telemetry is off', () => {
    window.__comfyDesktop2 = {
      isRemote: () => false,
      Telemetry: { capture: vi.fn() },
    }
    useRemoteConfigStore().acceptConfig({ enable_telemetry: false }, false)

    initHostTelemetry()

    expect(useTelemetry()).toBeNull()
  })

  it('registers the host telemetry sink when enable_telemetry and the bridge are present', () => {
    const capture = vi.fn()
    window.__comfyDesktop2 = { isRemote: () => false, Telemetry: { capture } }
    useRemoteConfigStore().acceptConfig({ enable_telemetry: true }, false)

    initHostTelemetry()
    useTelemetry()?.trackSignupOpened()

    expect(capture).toHaveBeenCalledWith(TelemetryEvents.USER_SIGN_UP_OPENED, {
      frontend_version: __COMFYUI_FRONTEND_VERSION__,
      frontend_commit: __COMFYUI_FRONTEND_COMMIT__,
    })
  })

  it('dispatches canonical billing events through the host registry', () => {
    const capture = vi.fn()
    window.__comfyDesktop2 = { isRemote: () => false, Telemetry: { capture } }
    useRemoteConfigStore().acceptConfig({ enable_telemetry: true }, false)

    initHostTelemetry()
    useTelemetry()?.trackBillingEvent({
      operation: 'subscription_checkout',
      stage: 'succeeded',
      outcome: 'success',
      billing_op_id: 'op-1',
      tier: 'pro',
    })

    expect(capture).toHaveBeenCalledWith(
      TelemetryEvents.BILLING_SUBSCRIPTION_CHECKOUT_SUCCEEDED,
      {
        operation: 'subscription_checkout',
        stage: 'succeeded',
        outcome: 'success',
        billing_op_id: 'op-1',
        tier: 'pro',
        frontend_version: __COMFYUI_FRONTEND_VERSION__,
        frontend_commit: __COMFYUI_FRONTEND_COMMIT__,
      },
    )
  })
})
