import { afterEach, describe, expect, it, vi } from 'vitest'

import { hostAllowsAgentAutoOpen } from '@/workbench/extensions/agent/services/agent/hostAgentAutoOpen'

const distribution = vi.hoisted(() => ({ isCloud: false, isDesktop: false }))
vi.mock(import('@/platform/distribution/types'), () => ({
  get isCloud() {
    return distribution.isCloud
  },
  get isDesktop() {
    return distribution.isDesktop
  }
}))

type BridgeFixture = {
  isRemote?: () => boolean
  shouldAutoOpenAgent?: () => boolean
}

function stubBridge(bridge: BridgeFixture | undefined): void {
  vi.stubGlobal('__comfyDesktop2', bridge)
}

describe('hostAllowsAgentAutoOpen', () => {
  afterEach(() => {
    distribution.isCloud = false
    distribution.isDesktop = false
  })

  it('allows plain web and Cloud', () => {
    stubBridge(undefined)
    expect(hostAllowsAgentAutoOpen()).toBe(true)
    distribution.isCloud = true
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
    distribution.isDesktop = true
    stubBridge(undefined)
    expect(hostAllowsAgentAutoOpen()).toBe(false)
  })

  it('blocks when the host hook throws', () => {
    stubBridge({
      isRemote: () => false,
      shouldAutoOpenAgent: () => {
        throw new Error('boom')
      }
    })
    expect(hostAllowsAgentAutoOpen()).toBe(false)
  })

  it('blocks when the host isRemote check throws', () => {
    stubBridge({
      isRemote: () => {
        throw new Error('boom')
      },
      shouldAutoOpenAgent: () => true
    })
    expect(hostAllowsAgentAutoOpen()).toBe(false)
  })
})
