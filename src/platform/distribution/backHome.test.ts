import { afterEach, describe, expect, it, vi } from 'vitest'

import { backHomeAction } from './backHome'

const runtime = vi.hoisted(() => ({
  isCloud: false,
  workspaceOrigin: 'https://app.comfy.org' as string | null
}))

vi.mock(import('./types'), () => ({
  get isCloud() {
    return runtime.isCloud
  }
}))

vi.mock(import('@/config/comfyApi'), () => ({
  getComfyWorkspaceOrigin: () => runtime.workspaceOrigin
}))

afterEach(() => {
  runtime.isCloud = false
  runtime.workspaceOrigin = 'https://app.comfy.org'
})

describe('backHomeAction', () => {
  it.for([
    { place: 'a local build', isCloud: false },
    { place: 'a cloud build', isCloud: true }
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
    { place: 'a cloud build', isCloud: true }
  ])(
    'offers nothing in $place of a Desktop that cannot show Home',
    ({ isCloud }) => {
      runtime.isCloud = isCloud
      vi.stubGlobal('__comfyDesktop2', {})

      expect(backHomeAction()).toBeUndefined()
    }
  )

  it('sends Cloud in a browser to the Comfy Workspace', () => {
    runtime.isCloud = true
    const assign = vi
      .spyOn(window.location, 'assign')
      .mockImplementation(() => undefined)

    backHomeAction()?.()

    expect(assign).toHaveBeenCalledOnce()
    const target = new URL(String(assign.mock.calls[0][0]))
    expect(target.origin).toBe('https://app.comfy.org')
    expect(target.pathname).toBe('/')
    expect(target.searchParams.get('utm_campaign')).toBe('comfy_menu_back_home')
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
