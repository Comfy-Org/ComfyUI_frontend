import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useToast } from '@/components/ui/toast/toastStore'
import { writeDeploymentSwitchProject } from './deploymentSwitchProject'
import {
  reloadForDeploymentSwitch,
  takeDeploymentSwitchLanding
} from './deploymentSwitchReload'

describe('deployment switch reload', () => {
  const reload = vi.fn()

  beforeEach(() => {
    sessionStorage.clear()
    vi.stubGlobal('location', { reload })
  })

  it('reloads, and lets only the next boot know a switch caused it', () => {
    reloadForDeploymentSwitch(() => {})

    expect(reload).toHaveBeenCalledOnce()
    expect(takeDeploymentSwitchLanding()).toBe(true)
    expect(takeDeploymentSwitchLanding()).toBe(false)
  })

  it.for(['pointerdown', 'keydown'])(
    'hands the page back once, without a landing toast, when it is still in use after the reload: %s',
    (type) => {
      const onStay = vi.fn()
      reloadForDeploymentSwitch(onStay)
      expect(onStay).not.toHaveBeenCalled()

      window.dispatchEvent(new Event(type))
      window.dispatchEvent(new Event(type))

      expect(onStay).toHaveBeenCalledOnce()
      expect(takeDeploymentSwitchLanding()).toBe(false)
    }
  )

  it('still reloads when the tab cannot store the landing mark', () => {
    vi.spyOn(window.sessionStorage, 'setItem').mockImplementation(() => {
      throw new DOMException('quota', 'QuotaExceededError')
    })

    reloadForDeploymentSwitch(() => {})

    expect(reload).toHaveBeenCalledOnce()
    expect(takeDeploymentSwitchLanding()).toBe(false)
  })

  it('reports no landing when the landing mark cannot be cleared', () => {
    reloadForDeploymentSwitch(() => {})
    vi.spyOn(window.sessionStorage, 'removeItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError')
    })

    expect(takeDeploymentSwitchLanding()).toBe(false)
  })

  it('aborts reload and shows failedToSwitch toast when persisting the project selection fails (4868113399)', () => {
    vi.spyOn(window.sessionStorage, 'setItem').mockImplementation(() => {
      throw new DOMException('quota', 'QuotaExceededError')
    })

    expect(
      writeDeploymentSwitchProject({
        workspaceId: 'ws-1',
        projectId: 'proj-b'
      })
    ).toBe('quota-exceeded')

    const onStay = vi.fn()
    const toastsBefore = useToast().toasts.length
    reloadForDeploymentSwitch(onStay, {
      workspaceId: 'ws-1',
      projectId: 'proj-b'
    })

    expect(reload).not.toHaveBeenCalled()
    expect(onStay).toHaveBeenCalledOnce()
    expect(takeDeploymentSwitchLanding()).toBe(false)
    expect(useToast().toasts.length).toBe(toastsBefore + 1)
    expect(useToast().toasts.at(-1)?.kind).toBe('error')
  })
})
