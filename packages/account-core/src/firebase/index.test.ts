import { respondToFetch } from '@comfyorg/test-utils/fetch'
import { fromAny } from '@total-typescript/shoehorn'
import type { Auth, User, UserCredential } from 'firebase/auth'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { FirebaseIdentityConfig } from './index'

const sdk = vi.hoisted(() => {
  const unsubscribe = vi.fn()
  const listeners: Array<(user: unknown) => void> = []
  const tokenListeners: Array<(user: unknown) => void> = []
  const resolvedAuth: {
    currentUser: unknown
    authStateReady: () => Promise<void>
  } = { currentUser: null, authStateReady: async () => {} }
  return {
    unsubscribe,
    listeners,
    tokenListeners,
    resolvedAuth,
    browserPopupRedirectResolver: class BrowserPopupRedirectResolver {},
    indexedDBLocalPersistence: { persistence: 'indexedDB' },
    browserLocalPersistence: { persistence: 'local' },
    browserSessionPersistence: { persistence: 'session' },
    getAuth: vi.fn(() => resolvedAuth),
    initializeAuth: vi.fn(() => resolvedAuth),
    inMemoryPersistence: { persistence: 'memory' },
    updateCurrentUser: vi.fn(
      async (auth: { currentUser: unknown }, user: unknown) => {
        auth.currentUser = user
      },
    ),
    onAuthStateChanged: vi.fn(
      (_auth: unknown, next: (user: unknown) => void) => {
        listeners.push(next)
        return unsubscribe
      },
    ),
    onIdTokenChanged: vi.fn((_auth: unknown, next: (user: unknown) => void) => {
      tokenListeners.push(next)
      return unsubscribe
    }),
    signInWithEmailAndPassword: vi.fn(() => new Promise(() => {})),
    signInWithCustomToken: vi.fn(() => new Promise(() => {})),
    createUserWithEmailAndPassword: vi.fn(() => new Promise(() => {})),
    sendPasswordResetEmail: vi.fn(() => new Promise(() => {})),
    signInWithPopup: vi.fn(() => new Promise(() => {})),
    signOut: vi.fn(async () => {}),
    updatePassword: vi.fn(async () => {}),
  }
})

const app = vi.hoisted(() => ({
  existing: [] as Array<{ name: string; options?: unknown }>,
  initializeApp: vi.fn((_options: unknown, name: string) => ({ name })),
  deleteApp: vi.fn(async () => {}),
}))

vi.mock<unknown>(import('firebase/app'), () => ({
  FirebaseError: class FirebaseError extends Error {
    constructor(
      readonly code: string,
      message: string,
    ) {
      super(message)
    }
  },
  deleteApp: app.deleteApp,
  getApps: () => app.existing,
  initializeApp: app.initializeApp,
}))

/**
 * A stand-in for the popup watch (tested on its own in popupWatch.test.ts):
 * it records the rules the identity hands over, so a test can play the popup
 * closing and a result arriving late in any order.
 */
const watch = vi.hoisted(() => {
  const state: {
    options?: {
      onAbandoned?: () => void
      onResumed?: () => void
      discardLateResult?: () => boolean
    }
  } = {}
  return {
    state,
    resolver: class WatchingResolver {},
    abandon: () => state.options?.onAbandoned?.(),
    /** The watch's rule for a late result: discard, or resume and deliver. */
    lateResult(): 'discarded' | 'kept' {
      if (state.options?.discardLateResult?.()) return 'discarded'
      state.options?.onResumed?.()
      return 'kept'
    },
  }
})

vi.mock<unknown>(import('./popupWatch'), () => ({
  watchedPopupRedirectResolver: watch.resolver,
  runWatchedPopup: (
    _provider: object,
    signIn: () => Promise<unknown>,
    callbacks: typeof watch.state.options,
  ) => {
    watch.state.options = callbacks
    return signIn()
  },
}))

vi.mock<unknown>(import('firebase/auth'), () => ({
  GoogleAuthProvider: class {
    addScope() {}
    setCustomParameters() {}
  },
  GithubAuthProvider: class {
    addScope() {}
    setCustomParameters() {}
  },
  browserPopupRedirectResolver: sdk.browserPopupRedirectResolver,
  indexedDBLocalPersistence: sdk.indexedDBLocalPersistence,
  browserLocalPersistence: sdk.browserLocalPersistence,
  browserSessionPersistence: sdk.browserSessionPersistence,
  getAuth: sdk.getAuth,
  initializeAuth: sdk.initializeAuth,
  inMemoryPersistence: sdk.inMemoryPersistence,
  updateCurrentUser: sdk.updateCurrentUser,
  onAuthStateChanged: sdk.onAuthStateChanged,
  onIdTokenChanged: sdk.onIdTokenChanged,
  signInWithPopup: sdk.signInWithPopup,
  signInWithEmailAndPassword: sdk.signInWithEmailAndPassword,
  signInWithCustomToken: sdk.signInWithCustomToken,
  createUserWithEmailAndPassword: sdk.createUserWithEmailAndPassword,
  sendPasswordResetEmail: sdk.sendPasswordResetEmail,
  signOut: sdk.signOut,
  updatePassword: sdk.updatePassword,
}))

async function makeIdentity() {
  const { createFirebaseIdentity } = await import('./index')
  return createFirebaseIdentity({ options: { apiKey: 'test' } })
}

const hostAuth = {
  name: 'host-auth',
  authStateReady: async () => {},
} as Partial<Auth> as Auth

const localStore = { type: 'LOCAL', store: 'localStorage' } as const
const indexedDbStore = { type: 'LOCAL', store: 'indexedDB' } as const
const sessionStore = { type: 'SESSION', store: 'sessionStorage' } as const

async function makeHostBoundIdentity() {
  const { createFirebaseIdentity } = await import('./index')
  return createFirebaseIdentity({ auth: hostAuth })
}

const testUser = { uid: 'user-1' } as Partial<User> as User
const testCredential = {
  user: testUser,
} as Partial<UserCredential> as UserCredential

interface Deferred<T> {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (reason: unknown) => void
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

beforeEach(() => {
  vi.resetModules()
  sdk.listeners.length = 0
  sdk.tokenListeners.length = 0
  sdk.resolvedAuth.currentUser = null
  sdk.resolvedAuth.authStateReady = async () => {}
  app.existing.length = 0
  app.initializeApp.mockClear()
  vi.useFakeTimers()
})

describe('createFirebaseIdentity over package-initialized Firebase', () => {
  it('initializes the app under the explicit default name, so a persisted session keyed by [DEFAULT] is restored', async () => {
    const { createFirebaseIdentity } = await import('./index')
    const identity = createFirebaseIdentity({
      options: { apiKey: 'test' },
      appName: '[DEFAULT]',
    })

    identity.onUserChanged(() => {})

    expect(app.initializeApp).toHaveBeenCalledWith(
      { apiKey: 'test' },
      '[DEFAULT]',
    )
  })

  it('reuses an app another entry already created under that name', async () => {
    const existingApp = { name: '[DEFAULT]', options: { apiKey: 'test' } }
    app.existing.push(existingApp)
    const { createFirebaseIdentity } = await import('./index')
    const identity = createFirebaseIdentity({
      options: { apiKey: 'test' },
      appName: '[DEFAULT]',
    })

    identity.onUserChanged(() => {})

    expect(app.initializeApp).not.toHaveBeenCalled()
    expect(sdk.getAuth).toHaveBeenCalledWith(existingApp)
  })

  it("applies the host persistence to an app another script already created, so its Auth is not left on platform defaults or silently on that script's dependencies", async () => {
    const existingApp = { name: '[DEFAULT]', options: { apiKey: 'test' } }
    app.existing.push(existingApp)
    const { createFirebaseIdentity } = await import('./index')
    const identity = createFirebaseIdentity({
      options: { apiKey: 'test' },
      appName: '[DEFAULT]',
      persistence: [localStore, indexedDbStore],
    })

    identity.onUserChanged(() => {})

    expect(app.initializeApp).not.toHaveBeenCalled()
    expect(sdk.initializeAuth).toHaveBeenCalledWith(existingApp, {
      persistence: [localStore, indexedDbStore],
      popupRedirectResolver: sdk.browserPopupRedirectResolver,
    })
    expect(sdk.getAuth).not.toHaveBeenCalled()
  })

  it('picks the host persistence from the resolved options when Auth is first resolved, not when the identity is created', async () => {
    const { createFirebaseIdentity } = await import('./index')
    const persistenceFor = vi.fn(() => [indexedDbStore, localStore])
    const identity = createFirebaseIdentity({
      options: () => ({ apiKey: 'runtime' }),
      appName: '[DEFAULT]',
      persistenceFor,
    })

    expect(persistenceFor).not.toHaveBeenCalled()

    identity.initialize()
    identity.initialize()

    expect(persistenceFor).toHaveBeenCalledExactlyOnceWith({
      apiKey: 'runtime',
    })
    expect(sdk.initializeAuth).toHaveBeenCalledWith(expect.anything(), {
      persistence: [indexedDbStore, localStore],
      popupRedirectResolver: sdk.browserPopupRedirectResolver,
    })
  })

  it('runs the host config thunk before reusing an existing app, so a resolve before remote config loads still fails closed', async () => {
    app.existing.push({ name: '[DEFAULT]', options: { apiKey: 'test' } })
    const options = vi.fn(() => {
      throw new Error('remote config not loaded')
    })
    const { createFirebaseIdentity } = await import('./index')
    const identity = createFirebaseIdentity({ options, appName: '[DEFAULT]' })

    expect(() => identity.initialize()).toThrow('remote config not loaded')
    expect(sdk.getAuth).not.toHaveBeenCalled()
  })

  it('throws instead of binding Auth to an existing app from a different project', async () => {
    app.existing.push({
      name: '[DEFAULT]',
      options: { apiKey: 'other', projectId: 'other-project' },
    })
    const { createFirebaseIdentity } = await import('./index')
    const identity = createFirebaseIdentity({
      options: { apiKey: 'test', projectId: 'this-project' },
      appName: '[DEFAULT]',
    })

    expect(() => identity.initialize()).toThrow(/different project/)
    expect(sdk.getAuth).not.toHaveBeenCalled()
    expect(sdk.initializeAuth).not.toHaveBeenCalled()
  })

  it.for([
    { shape: 'a single persistence', persistence: localStore },
    {
      shape: 'an ordered hierarchy',
      persistence: [localStore, indexedDbStore, sessionStore],
    },
  ])(
    'initializes Auth with $shape as the host listed it plus the popup resolver, since initializeAuth wires none and popup sign-in would throw auth/argument-error',
    async ({ persistence }) => {
      const { createFirebaseIdentity } = await import('./index')
      const identity = createFirebaseIdentity({
        options: { apiKey: 'test' },
        persistence,
      })

      identity.onUserChanged(() => {})

      expect(sdk.initializeAuth).toHaveBeenCalledWith(
        { name: 'comfy-account' },
        {
          persistence,
          popupRedirectResolver: sdk.browserPopupRedirectResolver,
        },
      )
      expect(sdk.getAuth).not.toHaveBeenCalled()
    },
  )

  it('stays on getAuth when the host chooses no persistence', async () => {
    const identity = await makeIdentity()

    identity.onUserChanged(() => {})

    expect(sdk.getAuth).toHaveBeenCalledWith({ name: 'comfy-account' })
    expect(sdk.initializeAuth).not.toHaveBeenCalled()
  })

  it('reads an options thunk only when the app first resolves, and once', async () => {
    const options = vi.fn(() => ({ apiKey: 'from-thunk' }))
    const { createFirebaseIdentity } = await import('./index')
    const identity = createFirebaseIdentity({ options })

    expect(options).not.toHaveBeenCalled()

    identity.initialize()
    identity.initialize()
    identity.onUserChanged(() => {})

    expect(options).toHaveBeenCalledOnce()
    expect(app.initializeApp).toHaveBeenCalledWith(
      { apiKey: 'from-thunk' },
      'comfy-account',
    )
  })

  it('resolves once no matter how often initialize() is called', async () => {
    const identity = await makeIdentity()

    identity.initialize()
    identity.initialize()

    expect(app.initializeApp).toHaveBeenCalledOnce()
    expect(sdk.getAuth).toHaveBeenCalledOnce()
  })
})

describe('popup sign-in with the popup watched', () => {
  const otherUser = { uid: 'user-2' } as Partial<User> as User

  /** The Firebase popup call, settled by the test. */
  function pendingPopup() {
    const popup = deferred<UserCredential>()
    sdk.signInWithPopup.mockReturnValueOnce(popup.promise)
    return popup
  }

  async function watchedIdentity() {
    const { createFirebaseIdentity } = await import('./index')
    return createFirebaseIdentity({
      options: { apiKey: 'test' },
      watchPopupSignIn: true,
    })
  }

  beforeEach(() => {
    watch.state.options = undefined
    sdk.initializeAuth.mockImplementation(() => sdk.resolvedAuth)
    sdk.signInWithEmailAndPassword.mockResolvedValue(testCredential)
  })

  it('creates Auth with the watching resolver and the persistence getAuth would pick', async () => {
    const identity = await watchedIdentity()

    identity.initialize()

    expect(sdk.getAuth).not.toHaveBeenCalled()
    expect(sdk.initializeAuth).toHaveBeenCalledWith(
      { name: 'comfy-account' },
      {
        persistence: [
          sdk.indexedDBLocalPersistence,
          sdk.browserLocalPersistence,
          sdk.browserSessionPersistence,
        ],
        popupRedirectResolver: watch.resolver,
      },
    )
  })

  it('keeps the host persistence when it chose one', async () => {
    const { createFirebaseIdentity } = await import('./index')
    const identity = createFirebaseIdentity({
      options: { apiKey: 'test' },
      persistence: [localStore],
      watchPopupSignIn: true,
    })

    identity.initialize()

    expect(sdk.initializeAuth).toHaveBeenCalledWith(
      { name: 'comfy-account' },
      { persistence: [localStore], popupRedirectResolver: watch.resolver },
    )
  })

  it('reuses an Auth that already exists for the app instead of failing, when it only asked for the watch', async () => {
    sdk.initializeAuth.mockImplementation(() => {
      throw Object.assign(new Error('already'), {
        code: 'auth/already-initialized',
      })
    })
    sdk.getAuth.mockImplementation(() => sdk.resolvedAuth)
    const identity = await watchedIdentity()

    expect(() => identity.initialize()).not.toThrow()
    expect(sdk.getAuth).toHaveBeenCalledWith({ name: 'comfy-account' })
  })

  it('still refuses an existing Auth when the host chose its own persistence', async () => {
    sdk.initializeAuth.mockImplementation(() => {
      throw Object.assign(new Error('already'), {
        code: 'auth/already-initialized',
      })
    })
    const { createFirebaseIdentity } = await import('./index')
    const identity = createFirebaseIdentity({
      options: { apiKey: 'test' },
      persistence: [localStore],
      watchPopupSignIn: true,
    })

    expect(() => identity.initialize()).toThrow('already')
  })

  it('still signs in, discarding late results, on an Auth that cannot say when its session restored', async () => {
    sdk.resolvedAuth.authStateReady = undefined as never
    pendingPopup()
    const identity = await watchedIdentity()
    const outcome = identity.signInWithGoogle({ onResumed: vi.fn() })
    await vi.advanceTimersByTimeAsync(0)

    watch.abandon()

    await expect(outcome).rejects.toMatchObject({
      code: 'auth/popup-closed-by-user',
    })
    expect(watch.lateResult()).toBe('discarded')
  })

  it('keeps a late result when the only change since the popup opened is the session restoring', async () => {
    let restored!: () => void
    sdk.resolvedAuth.authStateReady = () =>
      new Promise<void>((resolve) => {
        restored = resolve
      })
    pendingPopup()
    const identity = await watchedIdentity()
    void identity.signInWithGoogle({ onResumed: vi.fn() }).catch(() => {})
    await vi.advanceTimersByTimeAsync(0)

    sdk.resolvedAuth.currentUser = { uid: 'restored-user' }
    restored()
    await vi.advanceTimersByTimeAsync(0)
    watch.abandon()

    expect(watch.lateResult()).toBe('kept')
  })

  it('rejects with Firebase’s own dismissal the moment the popup closes with no result', async () => {
    pendingPopup()
    const identity = await watchedIdentity()
    const outcome = identity.signInWithGoogle()
    await vi.advanceTimersByTimeAsync(0)

    watch.abandon()

    await expect(outcome).rejects.toMatchObject({
      code: 'auth/popup-closed-by-user',
    })
  })

  it('resolves with the credential when the popup completes', async () => {
    const popup = pendingPopup()
    const identity = await watchedIdentity()
    const outcome = identity.signInWithGitHub()

    popup.resolve(testCredential)

    await expect(outcome).resolves.toBe(testCredential)
  })

  it('swallows Firebase’s own rejection of a popup it already reported as closed', async () => {
    const popup = pendingPopup()
    const identity = await watchedIdentity()
    const outcome = identity.signInWithGoogle()
    await vi.advanceTimersByTimeAsync(0)
    watch.abandon()
    await expect(outcome).rejects.toMatchObject({
      code: 'auth/popup-closed-by-user',
    })

    // Settling Firebase's own call afterwards must not surface anywhere; an
    // unhandled rejection would fail this run.
    popup.reject({ code: 'auth/popup-closed-by-user' })
    await vi.advanceTimersByTimeAsync(10_000)
  })

  it('rejects with Firebase’s own error when a watched popup fails for another reason', async () => {
    const popup = pendingPopup()
    const identity = await watchedIdentity()
    const outcome = identity.signInWithGoogle({ onResumed: vi.fn() })

    popup.reject({ code: 'auth/popup-blocked' })

    await expect(outcome).rejects.toMatchObject({ code: 'auth/popup-blocked' })
  })

  it('hands a late result to the host to finish when nothing else happened', async () => {
    const popup = pendingPopup()
    const onResumed = vi.fn()
    const identity = await watchedIdentity()
    void identity.signInWithGoogle({ onResumed }).catch(() => {})
    await vi.advanceTimersByTimeAsync(0)
    watch.abandon()

    expect(watch.lateResult()).toBe('kept')
    popup.resolve(testCredential)

    expect(onResumed).toHaveBeenCalledOnce()
    await expect(onResumed.mock.calls[0][0]).resolves.toBe(testCredential)
  })

  it('discards a late result no host asked to finish', async () => {
    pendingPopup()
    const identity = await watchedIdentity()
    void identity.signInWithGoogle().catch(() => {})
    await vi.advanceTimersByTimeAsync(0)
    watch.abandon()

    expect(watch.lateResult()).toBe('discarded')
  })

  it.for([
    [
      'an email sign-in',
      (identity: Awaited<ReturnType<typeof watchedIdentity>>) =>
        identity.signInWithEmail('a@b.co', 'pw'),
    ],
    [
      'an account creation',
      (identity: Awaited<ReturnType<typeof watchedIdentity>>) =>
        identity.createUserWithEmail('a@b.co', 'pw'),
    ],
    [
      'another popup',
      (identity: Awaited<ReturnType<typeof watchedIdentity>>) =>
        identity.signInWithGitHub(),
    ],
  ] as const)(
    'discards a late result once %s has started since',
    async ([, startAnother]) => {
      pendingPopup()
      const onResumed = vi.fn()
      const identity = await watchedIdentity()
      void identity.signInWithGoogle({ onResumed }).catch(() => {})
      await vi.advanceTimersByTimeAsync(0)
      watch.abandon()
      const lateResultRules = watch.state.options

      void startAnother(identity).catch(() => {})
      watch.state.options = lateResultRules

      expect(watch.lateResult()).toBe('discarded')
      expect(onResumed).not.toHaveBeenCalled()
    },
  )

  it('discards a late result once somebody else is signed in, such as from another tab', async () => {
    pendingPopup()
    const onResumed = vi.fn()
    const identity = await watchedIdentity()
    void identity.signInWithGoogle({ onResumed }).catch(() => {})
    await vi.advanceTimersByTimeAsync(0)
    watch.abandon()

    sdk.resolvedAuth.currentUser = otherUser

    expect(watch.lateResult()).toBe('discarded')
  })

  it('keeps a late result that replaces the account being switched away from', async () => {
    sdk.resolvedAuth.currentUser = otherUser
    pendingPopup()
    const onResumed = vi.fn()
    const identity = await watchedIdentity()
    void identity.signInWithGoogle({ onResumed }).catch(() => {})
    await vi.advanceTimersByTimeAsync(0)
    watch.abandon()

    expect(watch.lateResult()).toBe('kept')
  })

  it('discards a late result the host no longer wants', async () => {
    pendingPopup()
    const identity = await watchedIdentity()
    void identity
      .signInWithGoogle({ onResumed: vi.fn(), keepLateResult: () => false })
      .catch(() => {})
    await vi.advanceTimersByTimeAsync(0)
    watch.abandon()

    expect(watch.lateResult()).toBe('discarded')
  })

  it('watches popups on a host-owned Auth the host created with the watched resolver', async () => {
    const { createFirebaseIdentity, watchedPopupRedirectResolver } =
      await import('./index')
    expect(watchedPopupRedirectResolver).toBe(watch.resolver)
    pendingPopup()
    const identity = createFirebaseIdentity({
      auth: hostAuth,
      watchPopupSignIn: true,
    })
    const outcome = identity.signInWithGoogle()
    await vi.advanceTimersByTimeAsync(0)

    watch.abandon()

    await expect(outcome).rejects.toMatchObject({
      code: 'auth/popup-closed-by-user',
    })
  })

  it('leaves popups unwatched on an identity that did not ask', async () => {
    sdk.signInWithPopup.mockResolvedValueOnce(testCredential)
    const identity = await makeIdentity()

    await expect(identity.signInWithGoogle()).resolves.toBe(testCredential)
    expect(watch.state.options).toBeUndefined()
  })
})

describe('createFirebaseIdentity over a host-owned Auth', () => {
  it('binds every action and the listener to the given instance without initializing an app', async () => {
    sdk.signInWithPopup.mockResolvedValueOnce(testCredential)
    sdk.signInWithEmailAndPassword.mockResolvedValueOnce(testCredential)
    const identity = await makeHostBoundIdentity()

    identity.onUserChanged(() => {})
    await identity.signInWithGoogle()
    await identity.signInWithEmail('a@b.example', 'hunter22!')
    await identity.signOut()

    expect(
      app.initializeApp,
      'a second Firebase app would hold its own persistence and split the session',
    ).not.toHaveBeenCalled()
    for (const call of [
      sdk.onAuthStateChanged,
      sdk.signInWithPopup,
      sdk.signInWithEmailAndPassword,
      sdk.signOut,
    ]) {
      expect(call).toHaveBeenLastCalledWith(
        hostAuth,
        ...call.mock.lastCall!.slice(1),
      )
    }
  })
})

describe('createFirebaseIdentity state-changing calls stay pending until the SDK settles', () => {
  it.for([['signInWithEmail'], ['sendPasswordReset']] as const)(
    'keeps the %s caller pending past any deadline until the SDK op settles (FE-2172)',
    async ([method]) => {
      const call = deferred<UserCredential>()
      const sdkCall =
        method === 'sendPasswordReset'
          ? sdk.sendPasswordResetEmail
          : sdk.signInWithEmailAndPassword
      sdkCall.mockReturnValueOnce(call.promise)
      const identity = await makeIdentity()

      const attempt =
        method === 'sendPasswordReset'
          ? identity.sendPasswordReset('a@b.example')
          : identity.signInWithEmail('a@b.example', 'stalled')
      const settled = vi.fn()
      attempt.then(settled, settled)

      await vi.advanceTimersByTimeAsync(15_000 * 10)

      expect(
        settled,
        'the caller must not be released on any deadline while the SDK op is still running',
      ).not.toHaveBeenCalled()

      call.resolve(testCredential)
      await vi.advanceTimersByTimeAsync(0)

      expect(
        settled,
        'the caller settles only once the underlying SDK op does',
      ).toHaveBeenCalledOnce()
    },
  )

  it('never bounds account creation: a released caller with a live SDK call orphans the account', async () => {
    const identity = await makeIdentity()
    const settled = vi.fn()
    identity
      .createUserWithEmail('a@b.example', 'hunter22!')
      .then(settled, settled)

    await vi.advanceTimersByTimeAsync(15_000 * 10)

    expect(
      settled,
      'a rejected caller with a still-running SDK call orphans the account; every retry then fails email-already-in-use',
    ).not.toHaveBeenCalled()
  })

  it('leaves the interactive popup pending on the caller', async () => {
    const identity = await makeIdentity()
    const settled = vi.fn()
    identity.signInWithGoogle().then(settled, settled)

    await vi.advanceTimersByTimeAsync(15_000 * 10)

    expect(
      settled,
      'a user may legitimately take minutes in the popup; the SDK owns its cancellation errors',
    ).not.toHaveBeenCalled()
  })
})

describe('createFirebaseIdentity exclusive config', () => {
  it('cannot represent a config carrying both a host Auth and package app options', () => {
    const both = { auth: hostAuth, options: { apiKey: 'test' } }
    const asConfig = (config: FirebaseIdentityConfig): FirebaseIdentityConfig =>
      config
    // @ts-expect-error a config cannot carry both a host Auth and package app options
    asConfig(both)

    expect(
      both,
      'compile-time exclusivity guard; the runtime body only anchors the @ts-expect-error',
    ).toBeDefined()
  })
})

describe('sign-in and sign-out delegation', () => {
  it.for([['signInWithGoogle'], ['signInWithGitHub']] as const)(
    'resolves %s with the credential the popup returns',
    async ([method]) => {
      sdk.signInWithPopup.mockResolvedValueOnce(testCredential)
      const identity = await makeIdentity()

      await expect(identity[method]()).resolves.toBe(testCredential)
    },
  )

  it.for([['signInWithGoogle'], ['signInWithGitHub']] as const)(
    'propagates a popup failure from %s to the caller',
    async ([method]) => {
      sdk.signInWithPopup.mockRejectedValueOnce(
        new Error('auth/popup-closed-by-user'),
      )
      const identity = await makeIdentity()

      await expect(identity[method]()).rejects.toThrow(
        'auth/popup-closed-by-user',
      )
    },
  )

  it('resolves an email sign-in with the credential', async () => {
    sdk.signInWithEmailAndPassword.mockResolvedValueOnce(testCredential)
    const identity = await makeIdentity()

    await expect(
      identity.signInWithEmail('a@b.example', 'hunter22!'),
    ).resolves.toBe(testCredential)
  })

  it('propagates an email sign-in failure as the SDK error', async () => {
    sdk.signInWithEmailAndPassword.mockRejectedValueOnce(
      new Error('auth/wrong-password'),
    )
    const identity = await makeIdentity()

    await expect(
      identity.signInWithEmail('a@b.example', 'wrong'),
    ).rejects.toThrow('auth/wrong-password')
  })

  it('signs in with a custom token on the identity Auth', async () => {
    sdk.signInWithCustomToken.mockResolvedValueOnce(testCredential)
    const identity = await makeIdentity()

    await expect(identity.signInWithCustomToken('custom-token')).resolves.toBe(
      testCredential,
    )
    expect(sdk.signInWithCustomToken).toHaveBeenLastCalledWith(
      sdk.resolvedAuth,
      'custom-token',
    )
  })

  it('promotes a completed custom-token sign-in from in-memory Firebase Auth', async () => {
    const primary = fromAny<Auth, unknown>({
      currentUser: null,
      app: { name: 'primary', options: { apiKey: 'test' } },
    })
    sdk.signInWithCustomToken.mockResolvedValueOnce(testCredential)
    const { createFirebaseIdentity } = await import('./index')
    const identity = createFirebaseIdentity({ auth: primary })

    const result = await identity.signInWithCustomToken(
      'custom-token',
      new AbortController().signal,
    )

    expect(sdk.initializeAuth).toHaveBeenCalledWith(
      expect.objectContaining({
        name: expect.stringMatching(/^primary-custom-token-/),
      }),
      { persistence: sdk.inMemoryPersistence },
    )
    expect(sdk.signInWithCustomToken).toHaveBeenCalledWith(
      sdk.resolvedAuth,
      'custom-token',
    )
    expect(sdk.updateCurrentUser).toHaveBeenCalledWith(primary, testUser)
    expect(result.user).toBe(primary.currentUser)
    expect(app.deleteApp).toHaveBeenCalledOnce()
  })

  it('discards a custom-token result that arrives after a manual sign-in', async () => {
    const manualUser = { uid: 'manual' }
    const primary = {
      currentUser: null as unknown,
      app: { name: 'primary', options: { apiKey: 'test' } },
    }
    const pending = deferred<UserCredential>()
    sdk.signInWithCustomToken.mockImplementationOnce(() => pending.promise)
    const { createFirebaseIdentity } = await import('./index')
    const identity = createFirebaseIdentity({
      auth: fromAny<Auth, unknown>(primary),
    })
    const controller = new AbortController()
    const result = identity.signInWithCustomToken(
      'custom-token',
      controller.signal,
    )

    controller.abort()
    primary.currentUser = manualUser
    pending.resolve(testCredential)

    await expect(result).rejects.toBe(controller.signal.reason)
    expect(primary.currentUser).toBe(manualUser)
    expect(sdk.updateCurrentUser).not.toHaveBeenCalled()
    expect(app.deleteApp).toHaveBeenCalledOnce()
  })

  it('restores the remembered user when Firebase changes the account but rejects persistence', async () => {
    const remembered = { uid: 'remembered' }
    const primary = {
      currentUser: remembered as unknown,
      app: { name: 'primary', options: { apiKey: 'test' } },
    }
    sdk.signInWithCustomToken.mockResolvedValueOnce(testCredential)
    sdk.updateCurrentUser.mockImplementationOnce(async () => {
      primary.currentUser = testUser
      throw new Error('persistence failed')
    })
    const { createFirebaseIdentity } = await import('./index')
    const identity = createFirebaseIdentity({
      auth: fromAny<Auth, unknown>(primary),
    })

    await expect(
      identity.signInWithCustomToken(
        'custom-token',
        new AbortController().signal,
      ),
    ).rejects.toThrow('persistence failed')
    expect(primary.currentUser).toBe(remembered)
  })

  it('does not report a successful sign-in when Firebase finishes promotion after cancellation', async () => {
    const primary = {
      currentUser: null as unknown,
      app: { name: 'primary', options: { apiKey: 'test' } },
    }
    const promotion = deferred<void>()
    sdk.signInWithCustomToken.mockResolvedValueOnce(testCredential)
    sdk.updateCurrentUser.mockImplementationOnce(async () => {
      await promotion.promise
      primary.currentUser = testUser
    })
    const { createFirebaseIdentity } = await import('./index')
    const identity = createFirebaseIdentity({
      auth: fromAny<Auth, unknown>(primary),
    })
    const controller = new AbortController()
    const result = identity.signInWithCustomToken(
      'custom-token',
      controller.signal,
    )
    await vi.waitFor(() => expect(sdk.updateCurrentUser).toHaveBeenCalledOnce())
    controller.abort()
    promotion.resolve()

    await expect(result).rejects.toMatchObject({ name: 'AbortError' })
    expect(primary.currentUser).toBe(testUser)
  })

  it('rejects cancellation while the isolated Firebase app is being cleaned up', async () => {
    const primary = fromAny<Auth, unknown>({
      currentUser: null,
      app: { name: 'primary', options: { apiKey: 'test' } },
    })
    const cleanup = deferred<void>()
    sdk.signInWithCustomToken.mockResolvedValueOnce(testCredential)
    app.deleteApp.mockReturnValueOnce(cleanup.promise)
    const { createFirebaseIdentity } = await import('./index')
    const identity = createFirebaseIdentity({ auth: primary })
    const controller = new AbortController()
    const result = identity.signInWithCustomToken(
      'custom-token',
      controller.signal,
    )

    await vi.waitFor(() => expect(app.deleteApp).toHaveBeenCalledOnce())
    controller.abort()
    cleanup.resolve()

    await expect(result).rejects.toBe(controller.signal.reason)
  })

  it('signs out through the SDK', async () => {
    const identity = await makeIdentity()

    await expect(identity.signOut()).resolves.toBeUndefined()
    expect(sdk.signOut).toHaveBeenCalledOnce()
  })

  it('resolves a password reset', async () => {
    sdk.sendPasswordResetEmail.mockResolvedValueOnce(undefined)
    const identity = await makeIdentity()

    await expect(
      identity.sendPasswordReset('a@b.example'),
    ).resolves.toBeUndefined()
  })

  it('propagates a password-reset failure as the SDK error', async () => {
    sdk.sendPasswordResetEmail.mockRejectedValueOnce(
      new Error('auth/network-request-failed'),
    )
    const identity = await makeIdentity()

    await expect(identity.sendPasswordReset('a@b.example')).rejects.toThrow(
      'auth/network-request-failed',
    )
  })

  it('resolves a password reset for an unknown email as if it were sent', async () => {
    sdk.sendPasswordResetEmail.mockRejectedValueOnce({
      code: 'auth/user-not-found',
      message: 'Firebase: Error (auth/user-not-found).',
    })
    const identity = await makeIdentity()

    await expect(
      identity.sendPasswordReset('ghost@b.example'),
      'a reset that fails only for unknown emails tells the caller which emails have accounts',
    ).resolves.toBeUndefined()
  })

  it('updates the password of the signed-in user through the SDK', async () => {
    const user = { uid: 'u1' } as Partial<User> as User
    const { createFirebaseIdentity } = await import('./index')
    const identity = createFirebaseIdentity({
      auth: { ...hostAuth, currentUser: user } as Partial<Auth> as Auth,
    })

    await identity.updatePassword('hunter22!!')

    expect(sdk.updatePassword).toHaveBeenCalledWith(user, 'hunter22!!')
  })

  it('rejects a password update when nobody is signed in', async () => {
    const identity = await makeHostBoundIdentity()

    await expect(identity.updatePassword('hunter22!!')).rejects.toThrow(
      'No signed-in user',
    )
    expect(sdk.updatePassword).not.toHaveBeenCalled()
  })

  it('propagates a sign-out failure to the caller', async () => {
    sdk.signOut.mockRejectedValueOnce(new Error('auth/network-request-failed'))
    const identity = await makeIdentity()

    await expect(identity.signOut()).rejects.toThrow(
      'auth/network-request-failed',
    )
  })
})

describe('identity listener', () => {
  it('delivers every auth-state change Firebase fires, sign-out included', async () => {
    const identity = await makeIdentity()
    const seen: Array<User | null> = []
    identity.onUserChanged((user) => seen.push(user))

    sdk.listeners.forEach((next) => next(testUser))
    sdk.listeners.forEach((next) => next(null))

    expect(
      seen,
      'the session core relies on this port relaying both the restored user and the sign-out null',
    ).toEqual([testUser, null])
  })

  it('detaches the Firebase listener on unsubscribe', async () => {
    const identity = await makeIdentity()
    const unsubscribe = identity.onUserChanged(() => undefined)

    unsubscribe()

    expect(sdk.unsubscribe).toHaveBeenCalledOnce()
  })

  it('delivers every ID token change, refreshes for the same user included', async () => {
    const identity = await makeIdentity()
    const seen: Array<User | null> = []
    identity.onTokenChanged((user) => seen.push(user))

    sdk.tokenListeners.forEach((next) => next(testUser))
    sdk.tokenListeners.forEach((next) => next(testUser))
    sdk.tokenListeners.forEach((next) => next(null))

    expect(seen).toEqual([testUser, testUser, null])
  })

  it('detaches the token listener on unsubscribe', async () => {
    const identity = await makeIdentity()
    const unsubscribe = identity.onTokenChanged(() => undefined)

    unsubscribe()

    expect(sdk.unsubscribe).toHaveBeenCalledOnce()
  })

  it('reports no user before Auth is resolved, without resolving it', async () => {
    sdk.resolvedAuth.currentUser = testUser
    const identity = await makeIdentity()

    expect(
      identity.currentUser(),
      'a read-only query must not initialize the app: a host reads it before its config is loaded',
    ).toBeNull()
    expect(app.initializeApp).not.toHaveBeenCalled()
    expect(sdk.getAuth).not.toHaveBeenCalled()
  })

  it.for([
    ['nobody signed in', null],
    ['a signed-in user', testUser],
  ] as const)(
    'reads %s from the Auth instance once initialize() resolved it',
    async ([, user]) => {
      sdk.resolvedAuth.currentUser = user
      const identity = await makeIdentity()

      identity.initialize()

      expect(identity.currentUser()).toBe(user)
    },
  )
})

describe('resolveFirebaseIdentity', () => {
  const VALID_CONFIG = {
    apiKey: 'api-key',
    authDomain: 'cloud.firebaseapp.com',
    projectId: 'cloud',
    appId: '1:1:web:1',
  }

  const FEATURES_URL = 'https://cloud.example/api/features'

  it('resolves a ready, initialized identity from a well-formed /api/features response', async () => {
    respondToFetch(FEATURES_URL, () =>
      Response.json({ firebase_config: VALID_CONFIG }),
    )
    const { resolveFirebaseIdentity } = await import('./index')

    const identity = await resolveFirebaseIdentity({
      cloudBaseUrl: 'https://cloud.example',
      appName: 'well-formed',
    })

    expect(identity).toBeDefined()
    expect(app.initializeApp).toHaveBeenCalledWith(VALID_CONFIG, 'well-formed')
    expect(sdk.getAuth).toHaveBeenCalledOnce()
  })

  it.for([
    [
      'a non-OK response',
      () => Response.json({ firebase_config: VALID_CONFIG }, { status: 500 }),
    ],
    ['a malformed body', () => new Response('not json', { status: 200 })],
    [
      'a missing required field',
      () =>
        Response.json({
          firebase_config: { ...VALID_CONFIG, apiKey: undefined },
        }),
    ],
    [
      'a network failure',
      () => Promise.reject(new TypeError('Failed to fetch')),
    ],
  ] as const)(
    'settles no identity, never a rejection, on %s',
    async ([label, respond]) => {
      respondToFetch(FEATURES_URL, respond)
      const { resolveFirebaseIdentity } = await import('./index')

      await expect(
        resolveFirebaseIdentity({
          cloudBaseUrl: 'https://cloud.example',
          appName: label.replace(/\s+/g, '-'),
        }),
      ).resolves.toBeUndefined()
    },
  )

  it('settles no identity when the fetch outruns the timeout', async () => {
    vi.mocked(fetch).mockImplementation(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('The operation was aborted', 'AbortError'))
          })
        }),
    )
    const { resolveFirebaseIdentity } = await import('./index')

    const result = resolveFirebaseIdentity({
      cloudBaseUrl: 'https://cloud.example',
      appName: 'slow',
      timeoutMs: 5,
    })
    await vi.advanceTimersByTimeAsync(5)

    await expect(result).resolves.toBeUndefined()
  })

  it('settles no identity, not a throw, when a well-formed config fails the SDK’s own checks', async () => {
    // Same app name already registered for a different project: initialize()
    // throws from assertSameProject instead of resolving Auth.
    app.existing.push({
      name: 'bad-init',
      options: { apiKey: 'other', projectId: 'other-project' },
    })
    respondToFetch(FEATURES_URL, () =>
      Response.json({ firebase_config: VALID_CONFIG }),
    )
    const { resolveFirebaseIdentity } = await import('./index')

    await expect(
      resolveFirebaseIdentity({
        cloudBaseUrl: 'https://cloud.example',
        appName: 'bad-init',
      }),
    ).resolves.toBeUndefined()
  })

  it('fetches once and shares the resolved identity across concurrent callers with the same pair', async () => {
    respondToFetch(FEATURES_URL, () =>
      Response.json({ firebase_config: VALID_CONFIG }),
    )
    const { resolveFirebaseIdentity } = await import('./index')
    const options = {
      cloudBaseUrl: 'https://cloud.example',
      appName: 'memo-app',
    }

    const [first, second] = await Promise.all([
      resolveFirebaseIdentity(options),
      resolveFirebaseIdentity(options),
    ])

    expect(fetch).toHaveBeenCalledOnce()
    expect(first).toBe(second)
  })

  it('keys memoization by cloudBaseUrl: two origins under the same app name do not share a result', async () => {
    respondToFetch('https://one.example/api/features', () =>
      Response.json({ firebase_config: { ...VALID_CONFIG, projectId: 'one' } }),
    )
    respondToFetch('https://two.example/api/features', () =>
      Response.json({ firebase_config: { ...VALID_CONFIG, projectId: 'two' } }),
    )
    const { resolveFirebaseIdentity } = await import('./index')

    const [fromOne, fromTwo] = await Promise.all([
      resolveFirebaseIdentity({
        cloudBaseUrl: 'https://one.example',
        appName: 'shared-app-name',
      }),
      resolveFirebaseIdentity({
        cloudBaseUrl: 'https://two.example',
        appName: 'shared-app-name',
      }),
    ])

    expect(fetch).toHaveBeenCalledTimes(2)
    expect(fromOne).not.toBe(fromTwo)
  })

  it('does not cache a failed resolution: a later call re-fetches and can succeed', async () => {
    respondToFetch(FEATURES_URL, () =>
      Response.json({ firebase_config: VALID_CONFIG }),
    )
    respondToFetch(FEATURES_URL, () => new Response('not json'), { times: 1 })
    const { resolveFirebaseIdentity } = await import('./index')
    const options = {
      cloudBaseUrl: 'https://cloud.example',
      appName: 'evict-on-failure',
    }

    const first = await resolveFirebaseIdentity(options)
    expect(first).toBeUndefined()
    const second = await resolveFirebaseIdentity(options)

    expect(fetch).toHaveBeenCalledTimes(2)
    expect(second).toBeDefined()
  })

  it('shares one in-flight fetch even when it will end in failure', async () => {
    const response = deferred<Response>()
    vi.mocked(fetch).mockReturnValueOnce(response.promise)
    const { resolveFirebaseIdentity } = await import('./index')
    const options = {
      cloudBaseUrl: 'https://cloud.example',
      appName: 'concurrent-failure',
    }

    const callA = resolveFirebaseIdentity(options)
    const callB = resolveFirebaseIdentity(options)
    response.resolve(new Response('not json', { status: 200 }))

    const [a, b] = await Promise.all([callA, callB])
    expect(fetch).toHaveBeenCalledOnce()
    expect(a).toBeUndefined()
    expect(b).toBeUndefined()
  })

  it('keeps a successful resolution cached: a later call does not re-fetch', async () => {
    respondToFetch(FEATURES_URL, () =>
      Response.json({ firebase_config: VALID_CONFIG }),
    )
    const { resolveFirebaseIdentity } = await import('./index')
    const options = {
      cloudBaseUrl: 'https://cloud.example',
      appName: 'stays-cached',
    }

    const first = await resolveFirebaseIdentity(options)
    const second = await resolveFirebaseIdentity(options)

    expect(fetch).toHaveBeenCalledOnce()
    expect(first).toBe(second)
  })
})

describe('resolveStripePublishableKey', () => {
  const FEATURES_URL = 'https://cloud.example/api/features'

  it('resolves the key from a well-formed /api/features response', async () => {
    respondToFetch(FEATURES_URL, () =>
      Response.json({ stripe_publishable_key: 'pk_live_123' }),
    )
    const { resolveStripePublishableKey } = await import('./index')

    await expect(
      resolveStripePublishableKey({ cloudBaseUrl: 'https://cloud.example' }),
    ).resolves.toBe('pk_live_123')
  })

  it('settles undefined, never a rejection, when the server has no key configured', async () => {
    respondToFetch(FEATURES_URL, () => Response.json({}))
    const { resolveStripePublishableKey } = await import('./index')

    await expect(
      resolveStripePublishableKey({ cloudBaseUrl: 'https://cloud.example' }),
    ).resolves.toBeUndefined()
  })

  it('shares one /api/features fetch with resolveFirebaseIdentity on the same cloudBaseUrl and timeoutMs', async () => {
    respondToFetch('https://shared.example/api/features', () =>
      Response.json({
        firebase_config: {
          apiKey: 'api-key',
          authDomain: 'cloud.firebaseapp.com',
          projectId: 'cloud',
          appId: '1:1:web:1',
        },
        stripe_publishable_key: 'pk_live_123',
      }),
    )
    const { resolveFirebaseIdentity, resolveStripePublishableKey } =
      await import('./index')
    const options = {
      cloudBaseUrl: 'https://shared.example',
      timeoutMs: 4000,
    }

    const [identity, key] = await Promise.all([
      resolveFirebaseIdentity({ ...options, appName: 'shared-fetch-app' }),
      resolveStripePublishableKey(options),
    ])

    expect(fetch).toHaveBeenCalledOnce()
    expect(identity).toBeDefined()
    expect(key).toBe('pk_live_123')
  })

  it('does not cache a failed features fetch across consumers: a later call on the same pair re-fetches and succeeds', async () => {
    respondToFetch(FEATURES_URL, () =>
      Response.json({
        firebase_config: {
          apiKey: 'api-key',
          authDomain: 'cloud.firebaseapp.com',
          projectId: 'cloud',
          appId: '1:1:web:1',
        },
      }),
    )
    respondToFetch(FEATURES_URL, () => new Response('not json'), { times: 1 })
    const { resolveFirebaseIdentity, resolveStripePublishableKey } =
      await import('./index')
    const options = { cloudBaseUrl: 'https://cloud.example' }

    const failedKey = await resolveStripePublishableKey(options)
    expect(failedKey).toBeUndefined()
    const identity = await resolveFirebaseIdentity({
      ...options,
      appName: 'evict-across-consumers',
    })

    expect(fetch).toHaveBeenCalledTimes(2)
    expect(identity).toBeDefined()
  })

  it('recovers the Stripe key the same way: a failed fetch, then a later resolution yields the server key', async () => {
    respondToFetch(FEATURES_URL, () =>
      Response.json({ stripe_publishable_key: 'pk_live_123' }),
    )
    respondToFetch(FEATURES_URL, () => new Response('not json'), { times: 1 })
    const { resolveStripePublishableKey } = await import('./index')
    const options = { cloudBaseUrl: 'https://cloud.example' }

    const first = await resolveStripePublishableKey(options)
    expect(first).toBeUndefined()
    const second = await resolveStripePublishableKey(options)

    expect(fetch).toHaveBeenCalledTimes(2)
    expect(second).toBe('pk_live_123')
  })

  it('shares one in-flight fetch across concurrent callers on the same pair', async () => {
    const response = deferred<Response>()
    vi.mocked(fetch).mockReturnValueOnce(response.promise)
    const { resolveStripePublishableKey } = await import('./index')
    const options = { cloudBaseUrl: 'https://cloud.example' }

    const callA = resolveStripePublishableKey(options)
    const callB = resolveStripePublishableKey(options)
    response.resolve(Response.json({ stripe_publishable_key: 'pk_live_123' }))

    const [a, b] = await Promise.all([callA, callB])
    expect(fetch).toHaveBeenCalledOnce()
    expect(a).toBe('pk_live_123')
    expect(b).toBe('pk_live_123')
  })

  it('keeps a successful features fetch cached: a later call does not re-fetch', async () => {
    respondToFetch(FEATURES_URL, () =>
      Response.json({ stripe_publishable_key: 'pk_live_123' }),
    )
    const { resolveStripePublishableKey } = await import('./index')
    const options = { cloudBaseUrl: 'https://cloud.example' }

    const first = await resolveStripePublishableKey(options)
    const second = await resolveStripePublishableKey(options)

    expect(fetch).toHaveBeenCalledOnce()
    expect(first).toBe('pk_live_123')
    expect(second).toBe('pk_live_123')
  })
})

describe.for([
  ['resolveWebSessionProbe', 'web_session_probe'],
  ['resolveSsoEnabled', 'sso_enabled'],
] as const)('%s', ([resolver, key]) => {
  it.for([
    { body: { stripe_publishable_key: 'pk' }, expected: false },
    { body: { stripe_publishable_key: 'pk', [key]: false }, expected: false },
    { body: { stripe_publishable_key: 'pk', [key]: true }, expected: true },
  ])(
    'reads $body from the fetch resolveStripePublishableKey already shares',
    async ({ body, expected }) => {
      respondToFetch('https://probe.example/api/features', () =>
        Response.json(body),
      )
      const index = await import('./index')
      const options = { cloudBaseUrl: 'https://probe.example', timeoutMs: 4000 }

      const [, flag] = await Promise.all([
        index.resolveStripePublishableKey(options),
        index[resolver](options),
      ])

      expect(flag).toBe(expected)
      expect(fetch).toHaveBeenCalledOnce()
    },
  )
})

describe('resolveCloudTelemetryConfig', () => {
  it('reads the PostHog settings from the fetch resolveStripePublishableKey already shares', async () => {
    respondToFetch('https://telemetry.example/api/features', () =>
      Response.json({
        stripe_publishable_key: 'pk',
        posthog_project_token: 'phc_project',
        posthog_api_host: 'https://t.comfy.org',
        telemetry_disabled_events: ['billing.operation.started'],
      }),
    )
    const { resolveStripePublishableKey, resolveCloudTelemetryConfig } =
      await import('./index')
    const options = {
      cloudBaseUrl: 'https://telemetry.example',
      timeoutMs: 4000,
    }

    const [, config] = await Promise.all([
      resolveStripePublishableKey(options),
      resolveCloudTelemetryConfig(options),
    ])

    expect(config).toEqual({
      posthogProjectToken: 'phc_project',
      posthogApiHost: 'https://t.comfy.org',
      telemetryDisabledEvents: ['billing.operation.started'],
    })
    expect(fetch).toHaveBeenCalledOnce()
  })
})
