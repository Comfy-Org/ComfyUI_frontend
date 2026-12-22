import { fromPartial } from '@total-typescript/shoehorn'
import type { FirebaseApp } from 'firebase/app'
import type { Auth, User } from 'firebase/auth'
import { afterEach, assert, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock(import('firebase/app'), { spy: true })
vi.mock(import('firebase/auth'))

const RUNTIME_CONFIG = {
  apiKey: 'runtime-key',
  authDomain: 'runtime.firebaseapp.com',
  projectId: 'runtime',
  storageBucket: 'runtime.appspot.com',
  messagingSenderId: '999',
  appId: '999',
}

async function loadFresh() {
  vi.resetModules()
  const [identity, firebaseApp, firebaseAuth, remote] = await Promise.all([
    import('./firebaseIdentity'),
    import('firebase/app'),
    import('firebase/auth'),
    import('@/platform/remoteConfig/remoteConfigStore'),
  ])
  return { ...identity, ...firebaseApp, ...firebaseAuth, ...remote }
}

const defaultApp = fromPartial<FirebaseApp>({
  name: '[DEFAULT]',
  options: RUNTIME_CONFIG,
})
const signedIn = fromPartial<User>({ uid: 'user-1' })

/** Identity checks: the mock persistences are structurally alike, so equality could not tell the order apart. */
function expectPersistenceHierarchy(
  sdk: Pick<
    Awaited<ReturnType<typeof loadFresh>>,
    | 'initializeAuth'
    | 'browserLocalPersistence'
    | 'browserSessionPersistence'
    | 'indexedDBLocalPersistence'
    | 'browserPopupRedirectResolver'
  >,
) {
  expect(sdk.initializeAuth).toHaveBeenCalledWith(
    defaultApp,
    expect.objectContaining({
      popupRedirectResolver: sdk.browserPopupRedirectResolver,
    }),
  )
  const persistence = vi.mocked(sdk.initializeAuth).mock.lastCall?.[1]
    ?.persistence
  assert(Array.isArray(persistence))
  expect(persistence).toHaveLength(3)
  expect(persistence[0]).toBe(sdk.indexedDBLocalPersistence)
  expect(persistence[1]).toBe(sdk.browserLocalPersistence)
  expect(persistence[2]).toBe(sdk.browserSessionPersistence)
}

describe('firebaseIdentity', () => {
  beforeEach(() => {
    window.history.replaceState({}, '', '/')
  })

  it('initializes the default app from the remote config present at initialize(), not at import, reading IndexedDB first when localStorage holds no session, then localStorage, then session storage, with the popup resolver, leaving other localStorage keys as they were', async () => {
    localStorage.clear()
    localStorage.setItem('existing-setting', 'keep')
    const sdk = await loadFresh()
    const { firebaseIdentity, initializeApp, initializeAuth } = sdk
    vi.mocked(initializeApp).mockReturnValue(defaultApp)
    vi.mocked(initializeAuth).mockReturnValue(
      fromPartial<Auth>({ currentUser: signedIn }),
    )
    const remoteConfigStore = sdk.useRemoteConfigStore()
    remoteConfigStore.acceptConfig(
      { ...remoteConfigStore.config, firebase_config: RUNTIME_CONFIG },
      false,
    )

    firebaseIdentity.initialize()

    expect(initializeApp).toHaveBeenCalledWith(RUNTIME_CONFIG, '[DEFAULT]')
    expectPersistenceHierarchy(sdk)
    expect(firebaseIdentity.currentUser()).toBe(signedIn)
    expect(Object.keys(localStorage)).toEqual(['existing-setting'])
    expect(localStorage.getItem('existing-setting')).toBe('keep')
    localStorage.clear()
  })

  describe('when localStorage is nearly full', () => {
    const USER_KEY = `firebase:authUser:${RUNTIME_CONFIG.apiKey}:[DEFAULT]`

    beforeEach(() => {
      localStorage.clear()
      const setItem = localStorage.setItem.bind(localStorage)
      vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
        if (value.length > 1024) {
          throw new DOMException('quota', 'QuotaExceededError')
        }
        setItem(key, value)
      })
    })

    afterEach(() => {
      localStorage.clear()
    })

    async function initializedPersistence() {
      const sdk = await loadFresh()
      vi.mocked(sdk.initializeApp).mockReturnValue(defaultApp)
      vi.mocked(sdk.initializeAuth).mockReturnValue(fromPartial<Auth>({}))
      const remoteConfigStore = sdk.useRemoteConfigStore()
      remoteConfigStore.acceptConfig(
        { ...remoteConfigStore.config, firebase_config: RUNTIME_CONFIG },
        false,
      )
      sdk.firebaseIdentity.initialize()
      const persistence = vi.mocked(sdk.initializeAuth).mock.lastCall?.[1]
        ?.persistence
      assert(Array.isArray(persistence))
      return { sdk, persistence }
    }

    it('puts IndexedDB first when localStorage holds no signed-in user, so a session saved in IndexedDB is restored in place instead of failing its move into localStorage', async () => {
      const { sdk, persistence } = await initializedPersistence()

      expect(persistence).toHaveLength(3)
      expect(persistence[0]).toBe(sdk.indexedDBLocalPersistence)
      expect(persistence[1]).toBe(sdk.browserLocalPersistence)
      expect(persistence[2]).toBe(sdk.browserSessionPersistence)
      expect(Object.keys(localStorage)).toEqual([])
    })

    it('keeps localStorage first when it already holds the signed-in user, so a session another open tab owns is never moved out from under it', async () => {
      localStorage.setItem(USER_KEY, '{"uid":"user-1"}')

      const { sdk, persistence } = await initializedPersistence()

      expect(persistence[0]).toBe(sdk.browserLocalPersistence)
      expect(persistence[1]).toBe(sdk.indexedDBLocalPersistence)
      expect(localStorage.setItem).toHaveBeenCalledTimes(1)
      expect(Object.keys(localStorage)).toEqual([USER_KEY])
    })
  })

  describe('with room in localStorage', () => {
    const USER_KEY = `firebase:authUser:${RUNTIME_CONFIG.apiKey}:[DEFAULT]`

    beforeEach(() => {
      localStorage.clear()
    })

    afterEach(() => {
      localStorage.clear()
    })

    async function initializedPersistence() {
      const sdk = await loadFresh()
      vi.mocked(sdk.initializeApp).mockReturnValue(defaultApp)
      vi.mocked(sdk.initializeAuth).mockReturnValue(fromPartial<Auth>({}))
      const remoteConfigStore = sdk.useRemoteConfigStore()
      remoteConfigStore.acceptConfig(
        { ...remoteConfigStore.config, firebase_config: RUNTIME_CONFIG },
        false,
      )
      sdk.firebaseIdentity.initialize()
      const persistence = vi.mocked(sdk.initializeAuth).mock.lastCall?.[1]
        ?.persistence
      assert(Array.isArray(persistence))
      return { sdk, persistence }
    }

    it('puts IndexedDB first for a new sign-in whatever room localStorage has, and writes nothing to localStorage to decide', async () => {
      localStorage.setItem('unrelated', 'kept')
      const setItem = vi.spyOn(localStorage, 'setItem')

      const { sdk, persistence } = await initializedPersistence()

      expect(persistence[0]).toBe(sdk.indexedDBLocalPersistence)
      expect(persistence[1]).toBe(sdk.browserLocalPersistence)
      expect(setItem).not.toHaveBeenCalled()
      expect(Object.keys(localStorage)).toEqual(['unrelated'])
      setItem.mockRestore()
    })

    it('keeps localStorage first when it holds the signed-in user, so an existing session is never moved', async () => {
      localStorage.setItem(USER_KEY, '{"uid":"user-1"}')

      const { sdk, persistence } = await initializedPersistence()

      expect(persistence[0]).toBe(sdk.browserLocalPersistence)
      expect(persistence[1]).toBe(sdk.indexedDBLocalPersistence)
      expect(persistence[2]).toBe(sdk.browserSessionPersistence)
      expect(Object.keys(localStorage)).toEqual([USER_KEY])
    })
  })

  it('writes nothing to localStorage on import, before Auth initializes', async () => {
    const setItem = vi.spyOn(localStorage, 'setItem')

    await loadFresh()

    expect(setItem).not.toHaveBeenCalled()
    setItem.mockRestore()
  })

  it.for([{ dev: true }, { dev: false }])(
    'refuses to resolve while remote config is still unloaded instead of booting on build-time config (DEV: $dev)',
    async ({ dev }) => {
      vi.stubEnv('DEV', dev)
      const { firebaseIdentity, initializeApp, useRemoteConfigStore } =
        await loadFresh()
      useRemoteConfigStore().invalidate()

      expect(() => firebaseIdentity.initialize()).toThrow(/remote config/)
      expect(initializeApp).not.toHaveBeenCalled()
    },
  )

  it('boots on the build-time fallback config, without asserting, when the config fetch failed', async () => {
    const {
      firebaseIdentity,
      initializeApp,
      initializeAuth,
      useRemoteConfigStore,
    } = await loadFresh()
    vi.mocked(initializeApp).mockReturnValue(defaultApp)
    vi.mocked(initializeAuth).mockReturnValue(fromPartial<Auth>({}))
    const remoteConfigStore = useRemoteConfigStore()
    remoteConfigStore.acceptConfig({}, false)
    remoteConfigStore.failLoad(false)

    firebaseIdentity.initialize()

    expect(initializeApp).toHaveBeenCalledWith(
      expect.objectContaining({ projectId: 'dreamboothy-dev' }),
      '[DEFAULT]',
    )
    expect(console.error).not.toHaveBeenCalled()
  })

  it('initializes Auth on an existing [DEFAULT] app with the same persistence list and popup resolver instead of taking whatever its creator chose', async () => {
    const sdk = await loadFresh()
    const {
      firebaseIdentity,
      getApps,
      getAuth,
      initializeApp,
      initializeAuth,
    } = sdk
    const remoteConfigStore = sdk.useRemoteConfigStore()
    remoteConfigStore.acceptConfig(
      { ...remoteConfigStore.config, firebase_config: RUNTIME_CONFIG },
      false,
    )
    vi.mocked(getApps).mockReturnValue([defaultApp])
    vi.mocked(initializeAuth).mockReturnValue(
      fromPartial<Auth>({ currentUser: signedIn }),
    )

    firebaseIdentity.initialize()

    expectPersistenceHierarchy(sdk)
    expect(firebaseIdentity.currentUser()).toBe(signedIn)
    expect(initializeApp).not.toHaveBeenCalled()
    expect(getAuth).not.toHaveBeenCalled()
  })
})
