import { getActivePinia } from 'pinia'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { createApp, defineComponent } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'

import { defersEditorRuntime } from './editorRuntimeLoader'

const distribution = vi.hoisted(() => ({ isCloud: true }))

vi.mock(import('@/platform/distribution/types'), () => ({
  DISTRIBUTION: 'cloud' as const,
  get isCloud() {
    return distribution.isCloud
  },
  isDesktop: false,
  isNightly: false
}))

vi.mock(import('./editorRuntime'), () => ({
  startEditorRuntime: vi.fn(() => ({ host: {} }))
}))

const Page = defineComponent({ render: () => null })

async function freshLoader() {
  vi.resetModules()
  const loader = await import('./editorRuntimeLoader')
  const { startEditorRuntime } = await import('./editorRuntime')
  return { loader, startEditorRuntime }
}

function appWithRouter() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: Page },
      { path: '/cloud/signup', component: Page },
      { path: '/cloud/survey', component: Page }
    ]
  })
  const pinia = getActivePinia()
  if (!pinia) expect.unreachable('vitest.setup.ts provides the testing Pinia')
  return { router, app: createApp(Page), pinia }
}

describe('defersEditorRuntime', () => {
  it.for([
    { path: '/cloud/login', defers: true },
    { path: '/cloud/signup', defers: true },
    { path: '/cloud/forgot-password', defers: true },
    { path: '/', defers: false },
    { path: '/cloud/survey', defers: false },
    { path: '/cloud/user-check', defers: false },
    { path: '/oauth/consent', defers: false }
  ])(
    'on Cloud, $path defers the editor runtime: $defers',
    ({ path, defers }) => {
      expect(defersEditorRuntime(path)).toBe(defers)
    }
  )

  it('never defers outside Cloud', () => {
    distribution.isCloud = false
    onTestFinished(() => {
      distribution.isCloud = true
    })

    expect(defersEditorRuntime('/cloud/signup')).toBe(false)
  })
})

describe('editor runtime install', () => {
  it('opens a sign-in page without the runtime, holds an editor page for it, and installs it once', async () => {
    const { loader, startEditorRuntime } = await freshLoader()
    const { router, app, pinia } = appWithRouter()
    loader.requireEditorRuntime(router, app, pinia)

    await router.push('/cloud/signup')
    expect(startEditorRuntime).not.toHaveBeenCalled()
    expect(loader.useEditorRuntime().value).toBeUndefined()

    await router.push('/')
    expect(startEditorRuntime).toHaveBeenCalledExactlyOnceWith(app, pinia)
    expect(loader.useEditorRuntime().value).toBeDefined()

    await router.push('/cloud/survey')
    expect(startEditorRuntime).toHaveBeenCalledOnce()
  })

  it('installs the runtime after a sign-in page has painted', async () => {
    const { loader, startEditorRuntime } = await freshLoader()
    const { router, app, pinia } = appWithRouter()
    loader.requireEditorRuntime(router, app, pinia)
    loader.installEditorRuntimeAfterPaint(router, app, pinia)

    await router.push('/cloud/signup')

    await vi.waitFor(() =>
      expect(loader.useEditorRuntime().value).toBeDefined()
    )
    expect(startEditorRuntime).toHaveBeenCalledExactlyOnceWith(app, pinia)
    await expect(loader.ensureEditorRuntime(app, pinia)).resolves.toBe(
      loader.useEditorRuntime().value
    )
  })
})
