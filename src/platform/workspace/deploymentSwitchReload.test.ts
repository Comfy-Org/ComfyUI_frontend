import { safeSessionStorage } from '@comfyorg/shared-frontend-utils/safeStorage'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useToast } from '@/components/ui/toast/toastStore'
import {
  skipLeavePromptOnce,
  takeLeavePromptSkip,
} from '@/platform/workflow/management/leavePrompt'

import {
  hasPendingDeploymentSwitchProject,
  writeDeploymentSwitchProject,
} from './deploymentSwitchProject'
import {
  reloadForDeploymentSwitch,
  takeDeploymentSwitchLanding,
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
    },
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
        projectId: 'proj-b',
      }),
    ).toBe('quota-exceeded')

    const onStay = vi.fn()
    const toastsBefore = useToast().toasts.length
    reloadForDeploymentSwitch(onStay, {
      workspaceId: 'ws-1',
      projectId: 'proj-b',
    })

    expect(reload).not.toHaveBeenCalled()
    expect(onStay).toHaveBeenCalledOnce()
    expect(takeDeploymentSwitchLanding()).toBe(false)
    expect(useToast().toasts.length).toBe(toastsBefore + 1)
    expect(useToast().toasts.at(-1)?.kind).toBe('error')
  })

  it('rejects memory-backed storage for a non-null project while keeping null-selection unchanged (4868480669)', () => {
    vi.spyOn(safeSessionStorage, 'isPersistent', 'get').mockReturnValue(false)

    expect(
      writeDeploymentSwitchProject({
        workspaceId: 'ws-1',
        projectId: 'proj-b',
      }),
    ).toBe('failed')
    expect(writeDeploymentSwitchProject(null)).toBe('ok')

    const onStay = vi.fn()
    reloadForDeploymentSwitch(onStay, {
      workspaceId: 'ws-1',
      projectId: 'proj-b',
    })
    expect(reload).not.toHaveBeenCalled()
    expect(onStay).toHaveBeenCalledOnce()
  })

  it('restores the leave-prompt skip when persistence aborts reload, and keeps it on a successful reload (4868480676)', () => {
    skipLeavePromptOnce()
    reloadForDeploymentSwitch(() => {}, null)
    expect(reload).toHaveBeenCalledOnce()
    expect(takeLeavePromptSkip()).toBe(true)

    reload.mockClear()
    vi.spyOn(window.sessionStorage, 'setItem').mockImplementation(() => {
      throw new DOMException('quota', 'QuotaExceededError')
    })

    skipLeavePromptOnce()
    reloadForDeploymentSwitch(() => {}, {
      workspaceId: 'ws-1',
      projectId: 'proj-b',
    })
    expect(reload).not.toHaveBeenCalled()
    expect(takeLeavePromptSkip()).toBe(false)
  })

  it('does not clear the saved project marker on pointerdown during a slow reload (4868739653)', () => {
    const onStay = vi.fn()
    reloadForDeploymentSwitch(onStay, {
      workspaceId: 'ws-1',
      projectId: 'proj-b',
    })

    window.dispatchEvent(new Event('pointerdown'))

    expect(onStay).toHaveBeenCalledOnce()
    expect(takeDeploymentSwitchLanding()).toBe(false)
    expect(hasPendingDeploymentSwitchProject()).toBe(true)
  })
})
