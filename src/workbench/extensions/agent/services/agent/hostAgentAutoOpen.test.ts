import { reportError } from '@comfyorg/telemetry/reportError'
import { describe, expect, it, vi } from 'vitest'

import { hostAllowsAgentAutoOpen } from '@/workbench/extensions/agent/services/agent/hostAgentAutoOpen'

const distribution = vi.hoisted(() => ({
  isCloud: vi.fn(() => false),
  isDesktop: vi.fn(() => false),
}))
vi.mock(import('@/platform/distribution/types'), () => ({
  get isCloud() {
    return distribution.isCloud()
  },
  get isDesktop() {
    return distribution.isDesktop()
  },
}))

type BridgeFixture = {
  isRemote?: () => boolean
  shouldAutoOpenAgent?: () => boolean
}

function stubBridge(bridge: BridgeFixture | undefined): void {
  vi.stubGlobal('__comfyDesktop2', bridge)
}

describe('hostAllowsAgentAutoOpen', () => {
  it('allows plain web', () => {
    stubBridge(undefined)
    expect(hostAllowsAgentAutoOpen()).toBe(true)
  })

  it('allows Cloud even when a host hook says no', () => {
    distribution.isCloud.mockReturnValue(true)
    stubBridge({ shouldAutoOpenAgent: () => false })
    expect(hostAllowsAgentAutoOpen()).toBe(true)
  })

  it('allows a remote build shown in Desktop', () => {
    stubBridge({ isRemote: () => true })
    expect(hostAllowsAgentAutoOpen()).toBe(true)
  })

  it('blocks local Desktop unless the host says yes', () => {
    stubBridge({ isRemote: () => false })
    expect(hostAllowsAgentAutoOpen()).toBe(false)
    stubBridge({ isRemote: () => false, shouldAutoOpenAgent: () => false })
    expect(hostAllowsAgentAutoOpen()).toBe(false)
    stubBridge({ isRemote: () => false, shouldAutoOpenAgent: () => true })
    expect(hostAllowsAgentAutoOpen()).toBe(true)
  })

  it('blocks legacy Desktop, which has no bridge', () => {
    distribution.isDesktop.mockReturnValue(true)
    stubBridge(undefined)
    expect(hostAllowsAgentAutoOpen()).toBe(false)
  })

  it('blocks when the host hook throws and reports the failure once', () => {
    const failure = new Error('boom')
    stubBridge({
      isRemote: () => false,
      shouldAutoOpenAgent: () => {
        throw failure
      },
    })
    expect(hostAllowsAgentAutoOpen()).toBe(false)
    expect(hostAllowsAgentAutoOpen()).toBe(false)
    expect(reportError).toHaveBeenCalledExactlyOnceWith(failure, {
      errorType: 'failure_asking_desktop_agent_auto_open',
      surface: 'agent',
      level: 'warning',
    })
  })
})
