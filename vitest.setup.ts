import './packages/design-system/vitest.setup'
import { clearRegisteredLiteGraphTypes } from '@comfyorg/litegraph/litegraphInstance'
import {
  safeLocalStorage,
  safeSessionStorage,
} from '@comfyorg/shared-frontend-utils/safeStorage'
import { createTestingPinia } from '@pinia/testing'

import './vitest.mocks.setup'
import './vitest.network.setup'

import { disposePinia, setActivePinia } from 'pinia'
import { afterEach, beforeAll, beforeEach, vi } from 'vitest'

import { useRemoteConfigStore } from '@/platform/remoteConfig/remoteConfigStore'
import { StubPath2D } from '@/utils/__tests__/stubPath2D'

function testRuntimeConfig(): Window['__CONFIG__'] {
  return {
    subscription_required: true,
    mixpanel_token: 'test-token',
    comfy_api_base_url: 'https://stagingapi.comfy.org',
    comfy_platform_base_url: 'https://stagingplatform.comfy.org',
    firebase_config: {
      apiKey: 'test',
      authDomain: 'test.firebaseapp.com',
      projectId: 'test',
      storageBucket: 'test.appspot.com',
      messagingSenderId: '123',
      appId: '123',
    },
  }
}

beforeEach(({ task }) => {
  for (
    let current: typeof task | typeof task.suite = task;
    current;
    current = current.suite
  ) {
    if (current.concurrent) {
      throw new Error(
        'Frontend setup shares Pinia, timers, and DOM state. ' +
          'Keep this test and its ancestor suites sequential, or move it to ' +
          'a project with test-owned fixtures and no frontend setup.',
      )
    }
  }

  vi.stubGlobal('__VUE_DEVTOOLS_GLOBAL_HOOK__', { emit: vi.fn() })
  vi.stubGlobal('Path2D', StubPath2D)
  const pinia = createTestingPinia({ stubActions: false })
  setActivePinia(pinia)
  if (globalThis.window)
    useRemoteConfigStore(pinia).acceptConfig(testRuntimeConfig(), false)

  return () => disposePinia(pinia)
})

afterEach(() => {
  clearRegisteredLiteGraphTypes()
})

// Modules below `@/scripts/app` reach the singleton through `useApp()`. Route
// it to whatever `@/scripts/app` resolves to in the current test file (the
// real module, `__mocks__/app`, or an inline factory). The import is started
// but not awaited here: the app module's import tree includes `useApp()`
// callers, so awaiting it inside this factory would deadlock on itself.
const appBridge = vi.hoisted(() => ({
  loading: undefined as Promise<unknown> | undefined,
}))
vi.mock('@/scripts/appInstance', () => {
  let appModule: typeof import('@/scripts/app') | undefined
  appBridge.loading = import('@/scripts/app').then((m) => {
    appModule = m
  })
  return {
    useApp: () => {
      if (!appModule) throw new Error('@/scripts/app is still loading')
      return appModule.app
    },
  }
})
// Settle before vitest.timer.setup.ts resets the document so the app's DOM
// side effects are cleared like any other import-time DOM.
beforeAll(() => appBridge.loading, 60_000)
beforeEach(() => {
  safeLocalStorage.reset()
  safeSessionStorage.reset()
})

beforeEach(() => appBridge.loading)

// Augment Window interface for tests
declare global {
  interface Window {
    __CONFIG__: {
      mixpanel_token?: string
      require_whitelist?: boolean
      subscription_required?: boolean
      max_upload_size?: number
      comfy_api_base_url?: string
      comfy_platform_base_url?: string
      firebase_config?: {
        apiKey: string
        authDomain: string
        databaseURL?: string
        projectId: string
        storageBucket: string
        messagingSenderId: string
        appId: string
        measurementId?: string
      }
      server_health_alert?: {
        message: string
        tooltip?: string
        severity?: 'info' | 'warning' | 'error'
        badge?: string
      }
    }
  }
}

// Define global variables for tests
globalThis.__COMFYUI_FRONTEND_VERSION__ = '1.24.0'
globalThis.__SENTRY_DSN__ = ''
globalThis.__ALGOLIA_APP_ID__ = ''
globalThis.__ALGOLIA_API_KEY__ = ''
globalThis.__USE_PROD_CONFIG__ = false
globalThis.__DISTRIBUTION__ = 'localhost'
globalThis.__IS_NIGHTLY__ = false

// Mock Worker for extendable-media-recorder
globalThis.Worker = vi.fn(function () {
  return {
    postMessage: vi.fn(),
    terminate: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }
})
