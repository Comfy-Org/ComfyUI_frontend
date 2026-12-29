import { fromPartial } from '@total-typescript/shoehorn'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'

import { backHomeAction } from './backHome'

const runtime = vi.hoisted(() => ({
  isCloud: false,
  workspaceOrigin: 'https://app.comfy.org' as string | null,
}))

vi.mock(import('./types'), () => ({
  get isCloud() {
    return runtime.isCloud
  },
}))

vi.mock(import('@/config/comfyApi'), () => ({
  getComfyWorkspaceOrigin: () => runtime.workspaceOrigin,
}))

function setActiveWorkspace(id: string | null) {
  Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: id })
}

afterEach(() => {
  runtime.isCloud = false
  runtime.workspaceOrigin = 'https://app.comfy.org'
})

describe('backHomeAction', () => {
  it.for([
    { place: 'a local build', isCloud: false },
    { place: 'a cloud build', isCloud: true },
  ])('asks Desktop to show Home from $place', ({ isCloud }) => {
    runtime.isCloud = isCloud
    const showHome = vi.fn()
    const assign = vi.spyOn(window.location, 'assign')
    vi.stubGlobal('__comfyDesktop2', { showHome })

    backHomeAction()?.()

    expect(showHome).toHaveBeenCalledOnce()
    expect(assign).not.toHaveBeenCalled()
  })

  it.for([
    { place: 'a local build', isCloud: false },
    { place: 'a cloud build', isCloud: true },
  ])(
    'offers nothing in $place of a Desktop that cannot show Home',
    ({ isCloud }) => {
      runtime.isCloud = isCloud
      vi.stubGlobal('__comfyDesktop2', {})

      expect(backHomeAction()).toBeUndefined()
    },
  )

  function workspaceTab(href: () => string) {
    const replace = vi.fn()
    const tab = {
      location: {
        get href() {
          return href()
        },
        replace,
      },
      focus: vi.fn(),
      postMessage: vi.fn(),
    }
    return { tab, replace }
  }

  function reusedWorkspaceTab() {
    return workspaceTab(() => {
      throw new DOMException('cross-origin', 'SecurityError')
    })
  }

  it('opens the Comfy Workspace from Cloud in a new tab', () => {
    runtime.isCloud = true
    const { tab, replace } = workspaceTab(() => 'about:blank')
    const open = vi
      .spyOn(window, 'open')
      .mockReturnValue(fromPartial<Window>(tab))
    const assign = vi.spyOn(window.location, 'assign')

    backHomeAction()?.()

    expect(open).toHaveBeenCalledWith('', 'comfy-workspace')
    expect(replace).toHaveBeenCalledOnce()
    const target = new URL(String(replace.mock.calls[0][0]))
    expect(target.origin).toBe('https://app.comfy.org')
    expect(target.pathname).toBe('/')
    expect(target.searchParams.get('utm_campaign')).toBe('comfy_menu_back_home')
    expect(target.searchParams.has('workspace')).toBe(false)
    expect(tab.focus).toHaveBeenCalledOnce()
    expect(tab.postMessage).not.toHaveBeenCalled()
    expect(assign).not.toHaveBeenCalled()
  })

  it('opens the Comfy Workspace in the team the user is working in', () => {
    runtime.isCloud = true
    const backHome = backHomeAction()
    setActiveWorkspace('ws_team-1')
    const { tab, replace } = workspaceTab(() => 'about:blank')
    vi.spyOn(window, 'open').mockReturnValue(fromPartial<Window>(tab))

    backHome?.()

    const target = new URL(String(replace.mock.calls[0][0]))
    expect(target.searchParams.get('workspace')).toBe('ws_team-1')
    expect(target.searchParams.get('utm_campaign')).toBe('comfy_menu_back_home')
  })

  it('switches back to the Comfy Workspace tab it opened before, as it was', () => {
    runtime.isCloud = true
    setActiveWorkspace('ws_team-2')
    const { tab, replace } = reusedWorkspaceTab()
    vi.spyOn(window, 'open').mockReturnValue(fromPartial<Window>(tab))

    backHomeAction()?.()

    expect(replace).not.toHaveBeenCalled()
    expect(tab.focus).toHaveBeenCalledOnce()
  })

  it('tells the Comfy Workspace tab it opened before which team the user is working in', () => {
    runtime.isCloud = true
    setActiveWorkspace('ws_team-2')
    const { tab } = reusedWorkspaceTab()
    vi.spyOn(window, 'open').mockReturnValue(fromPartial<Window>(tab))

    backHomeAction()?.()

    expect(tab.postMessage).toHaveBeenCalledExactlyOnceWith(
      { type: 'comfy:show-workspace', workspace: 'ws_team-2' },
      'https://app.comfy.org',
    )
  })

  it('tells the Comfy Workspace tab nothing when the user is in no team', () => {
    runtime.isCloud = true
    const { tab } = reusedWorkspaceTab()
    vi.spyOn(window, 'open').mockReturnValue(fromPartial<Window>(tab))

    backHomeAction()?.()

    expect(tab.postMessage).not.toHaveBeenCalled()
    expect(tab.focus).toHaveBeenCalledOnce()
  })

  it('goes to the Comfy Workspace in this tab when the browser blocks new tabs', () => {
    runtime.isCloud = true
    vi.spyOn(window, 'open').mockReturnValue(null)
    const assign = vi
      .spyOn(window.location, 'assign')
      .mockImplementation(() => undefined)

    backHomeAction()?.()

    expect(assign).toHaveBeenCalledOnce()
    expect(new URL(String(assign.mock.calls[0][0])).origin).toBe(
      'https://app.comfy.org',
    )
  })

  it('offers nothing on Cloud without a Comfy Workspace', () => {
    runtime.isCloud = true
    runtime.workspaceOrigin = null

    expect(backHomeAction()).toBeUndefined()
  })

  it('offers nothing on a self-hosted ComfyUI', () => {
    expect(backHomeAction()).toBeUndefined()
  })
})
