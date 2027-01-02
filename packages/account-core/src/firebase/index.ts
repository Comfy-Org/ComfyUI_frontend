import type { FirebaseApp, FirebaseOptions } from 'firebase/app'
import { FirebaseError, deleteApp, getApps, initializeApp } from 'firebase/app'
import type { Auth, Dependencies, User, UserCredential } from 'firebase/auth'
import {
  GithubAuthProvider,
  GoogleAuthProvider,
  browserLocalPersistence,
  browserPopupRedirectResolver,
  browserSessionPersistence,
  createUserWithEmailAndPassword,
  getAuth,
  indexedDBLocalPersistence,
  initializeAuth,
  inMemoryPersistence,
  onAuthStateChanged,
  onIdTokenChanged,
  sendPasswordResetEmail,
  signInWithCustomToken,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateCurrentUser,
  updatePassword,
} from 'firebase/auth'

import type { AccountIdentity } from '#/core/identity'
import { brandIdentity } from '#/core/identity'
import { isFirebaseAuthErrorLike } from '#/firebaseAuthError'

import type { CloudFeatures } from './configSource'
import { fetchCloudFeatures } from './configSource'
import { runWatchedPopup, watchedPopupRedirectResolver } from './popupWatch'

export { watchedPopupRedirectResolver } from './popupWatch'

export interface FirebaseIdentityAppConfig {
  readonly options: FirebaseOptions | (() => FirebaseOptions)
  readonly appName?: string
  readonly persistence?: Dependencies['persistence']
  readonly persistenceFor?: (
    options: FirebaseOptions,
  ) => Dependencies['persistence']
  readonly watchPopupSignIn?: boolean
  readonly auth?: never
}

export interface FirebaseIdentityAuthConfig {
  readonly auth: Auth
  readonly watchPopupSignIn?: boolean
  readonly options?: never
  readonly appName?: never
  readonly persistence?: never
  readonly persistenceFor?: never
}

export type FirebaseIdentityConfig =
  | FirebaseIdentityAppConfig
  | FirebaseIdentityAuthConfig

export interface PopupSignInOptions {
  readonly onResumed?: (credential: Promise<UserCredential>) => void
  readonly keepLateResult?: () => boolean
}

export interface FirebaseIdentity extends AccountIdentity<User> {
  onUserChanged: (callback: (user: User | null) => void) => () => void
  onTokenChanged: (callback: (user: User | null) => void) => () => void
  initialize: () => void
  currentUser: () => User | null
  signInWithGoogle: (options?: PopupSignInOptions) => Promise<UserCredential>
  signInWithGitHub: (options?: PopupSignInOptions) => Promise<UserCredential>
  signInWithEmail: (email: string, password: string) => Promise<UserCredential>
  signInWithCustomToken: (
    token: string,
    signal?: AbortSignal,
    onPromoting?: () => void,
  ) => Promise<UserCredential>
  createUserWithEmail: (
    email: string,
    password: string,
  ) => Promise<UserCredential>
  sendPasswordReset: (email: string) => Promise<void>
  updatePassword: (newPassword: string) => Promise<void>
  signOut: () => Promise<void>
}

function googleProvider(): GoogleAuthProvider {
  const provider = new GoogleAuthProvider()
  provider.addScope('email')
  provider.setCustomParameters({ prompt: 'select_account' })
  return provider
}

function githubProvider(): GithubAuthProvider {
  const provider = new GithubAuthProvider()
  provider.addScope('user:email')
  provider.setCustomParameters({ prompt: 'select_account' })
  return provider
}

function resolveUnknownEmailAsSent(error: unknown): void {
  if (isFirebaseAuthErrorLike(error) && error.code === 'auth/user-not-found') {
    return
  }
  throw error
}

interface AuthResolver {
  resolve: () => Auth
  peek: () => Auth | undefined
}

function getAuthPersistence(): Dependencies['persistence'] {
  return [
    indexedDBLocalPersistence,
    browserLocalPersistence,
    browserSessionPersistence,
  ]
}

function assertSameProject(
  existing: FirebaseOptions,
  requested: FirebaseOptions,
  appName: string,
): void {
  const mismatch = (['projectId', 'apiKey', 'authDomain'] as const)
    .filter((key) => existing[key] !== requested[key])
    .join(', ')
  if (mismatch) {
    throw new Error(
      `Firebase app "${appName}" already exists for a different project (${mismatch})`,
    )
  }
}

function authDependencies(
  persistence: Dependencies['persistence'],
  watchPopupSignIn: boolean | undefined,
): Dependencies | undefined {
  if (!persistence && !watchPopupSignIn) return undefined
  return {
    persistence: persistence ?? getAuthPersistence(),
    popupRedirectResolver: watchPopupSignIn
      ? watchedPopupRedirectResolver
      : browserPopupRedirectResolver,
  }
}

function initializeOrReuse(
  app: FirebaseApp,
  dependencies: Dependencies,
  mayReuse: boolean,
): Auth {
  try {
    return initializeAuth(app, dependencies)
  } catch (error) {
    if (
      mayReuse &&
      isFirebaseAuthErrorLike(error) &&
      error.code === 'auth/already-initialized'
    ) {
      return getAuth(app)
    }
    throw error
  }
}

function authResolver(config: FirebaseIdentityConfig): AuthResolver {
  if (config.auth) {
    const { auth } = config
    return { resolve: () => auth, peek: () => auth }
  }
  const appName = config.appName ?? 'comfy-account'
  let resolved: Auth | undefined
  const resolve = (): Auth => {
    if (resolved) return resolved
    const options =
      typeof config.options === 'function' ? config.options() : config.options
    const existing = getApps().find((app) => app.name === appName)
    if (existing) assertSameProject(existing.options, options, appName)
    const app = existing ?? initializeApp(options, appName)
    const persistence = config.persistenceFor
      ? config.persistenceFor(options)
      : config.persistence
    const dependencies = authDependencies(persistence, config.watchPopupSignIn)
    resolved = dependencies
      ? initializeOrReuse(app, dependencies, !persistence)
      : getAuth(app)
    return resolved
  }
  return { resolve, peek: () => resolved }
}

let isolatedSignInId = 0

async function signInWithAbort(
  auth: Auth,
  token: string,
  signal: AbortSignal,
  onPromoting?: () => void,
): Promise<UserCredential> {
  const checkAbort = () => {
    if (signal.aborted) {
      throw signal.reason ?? new DOMException('Sign-in cancelled', 'AbortError')
    }
  }
  checkAbort()
  const app = initializeApp(
    auth.app.options,
    `${auth.app.name}-custom-token-${++isolatedSignInId}`,
  )
  let cleanup: Promise<void> | undefined
  const dispose = () => (cleanup ??= deleteApp(app).catch(() => {}))
  signal.addEventListener('abort', dispose, { once: true })
  let credential: UserCredential
  try {
    const isolated = initializeAuth(app, { persistence: inMemoryPersistence })
    isolated.tenantId = auth.tenantId
    credential = await signInWithCustomToken(isolated, token)
    checkAbort()
    signal.removeEventListener('abort', dispose)
    onPromoting?.()
    const previous = auth.currentUser
    try {
      await updateCurrentUser(auth, credential.user)
    } catch (error) {
      if (
        auth.currentUser !== previous &&
        auth.currentUser?.uid === credential.user.uid
      ) {
        await updateCurrentUser(auth, previous).catch(() => {})
      }
      throw error
    }
  } finally {
    signal.removeEventListener('abort', dispose)
    await dispose()
  }
  checkAbort()
  const user = auth.currentUser
  if (!user || user.uid !== credential.user.uid) {
    throw new Error('Firebase did not adopt the custom-token user')
  }
  return { ...credential, user }
}

export function createFirebaseIdentity(
  config: FirebaseIdentityConfig,
): FirebaseIdentity {
  const { resolve: auth, peek } = authResolver(config)
  let signInsStarted = 0

  function popupSignIn(
    createProvider: () => GoogleAuthProvider | GithubAuthProvider,
    options: PopupSignInOptions | undefined,
  ): Promise<UserCredential> {
    const started = ++signInsStarted
    const provider = createProvider()
    const signIn = () => signInWithPopup(auth(), provider)
    if (!config.watchPopupSignIn) return signIn()
    let restoredUserAtStart: string | null | undefined = null
    void Promise.resolve()
      .then(() => auth().authStateReady())
      .then(() => {
        restoredUserAtStart = auth().currentUser?.uid
      })
      .catch(() => {})
    return new Promise((resolve, reject) => {
      const firebaseCall = runWatchedPopup(provider, signIn, {
        onAbandoned: () =>
          reject(
            new FirebaseError(
              'auth/popup-closed-by-user',
              'The popup has been closed by the user before finalizing the operation.',
            ),
          ),
        discardLateResult: () =>
          !options?.onResumed ||
          signInsStarted !== started ||
          auth().currentUser?.uid !== restoredUserAtStart ||
          options.keepLateResult?.() === false,
        onResumed: () => options?.onResumed?.(firebaseCall),
      })
      firebaseCall.then(resolve, reject)
    })
  }

  return {
    ...brandIdentity<User>({
      onUserChanged: (callback) => onAuthStateChanged(auth(), callback),
    }),
    onTokenChanged: (callback) => onIdTokenChanged(auth(), callback),
    initialize: () => {
      auth()
    },
    currentUser: () => peek()?.currentUser ?? null,
    signInWithGoogle: (options) => popupSignIn(googleProvider, options),
    signInWithGitHub: (options) => popupSignIn(githubProvider, options),
    signInWithEmail: (email, password) => {
      signInsStarted += 1
      return signInWithEmailAndPassword(auth(), email, password)
    },
    signInWithCustomToken: (token, signal, onPromoting) => {
      signInsStarted += 1
      return signal
        ? signInWithAbort(auth(), token, signal, onPromoting)
        : signInWithCustomToken(auth(), token)
    },
    createUserWithEmail: (email, password) => {
      signInsStarted += 1
      return createUserWithEmailAndPassword(auth(), email, password)
    },
    sendPasswordReset: (email) =>
      sendPasswordResetEmail(auth(), email).catch(resolveUnknownEmailAsSent),
    updatePassword: (newPassword) => {
      const user = auth().currentUser
      return user
        ? updatePassword(user, newPassword)
        : Promise.reject(
            new Error('No signed-in user to update the password for'),
          )
    },
    signOut: () => signOut(auth()),
  }
}

export interface ResolveFirebaseIdentityOptions {
  readonly cloudBaseUrl: string
  readonly appName: string
  readonly persistence?: Dependencies['persistence']
  readonly timeoutMs?: number
}

const featureResolutions = new Map<string, Promise<CloudFeatures>>()

function resolveCloudFeatures(
  cloudBaseUrl: string,
  timeoutMs: number | undefined,
): Promise<CloudFeatures> {
  const key = `${cloudBaseUrl} ${timeoutMs ?? ''}`
  let resolution = featureResolutions.get(key)
  if (!resolution) {
    resolution = fetchCloudFeatures(cloudBaseUrl, { timeoutMs })
    void resolution.then((features) => {
      if (
        !features.firebaseConfig &&
        !features.stripePublishableKey &&
        featureResolutions.get(key) === resolution
      ) {
        featureResolutions.delete(key)
      }
    })
    featureResolutions.set(key, resolution)
  }
  return resolution
}

const identityResolutions = new Map<
  string,
  Promise<FirebaseIdentity | undefined>
>()

export function resolveFirebaseIdentity(
  options: ResolveFirebaseIdentityOptions,
): Promise<FirebaseIdentity | undefined> {
  const { cloudBaseUrl, appName, persistence, timeoutMs } = options
  const key = `${appName} ${cloudBaseUrl}`
  let resolution = identityResolutions.get(key)
  if (!resolution) {
    resolution = resolveCloudFeatures(cloudBaseUrl, timeoutMs).then(
      ({ firebaseConfig }) => {
        if (!firebaseConfig) return undefined
        try {
          const identity = createFirebaseIdentity({
            options: firebaseConfig,
            appName,
            persistence,
          })
          identity.initialize()
          return identity
        } catch {
          return undefined
        }
      },
    )
    void resolution.then((identity) => {
      if (!identity && identityResolutions.get(key) === resolution) {
        identityResolutions.delete(key)
      }
    })
    identityResolutions.set(key, resolution)
  }
  return resolution
}

export interface ResolveStripePublishableKeyOptions {
  readonly cloudBaseUrl: string
  readonly timeoutMs?: number
}

export function resolveStripePublishableKey(
  options: ResolveStripePublishableKeyOptions,
): Promise<string | undefined> {
  return resolveCloudFeatures(options.cloudBaseUrl, options.timeoutMs).then(
    ({ stripePublishableKey }) => stripePublishableKey,
  )
}

export type CloudTelemetryConfig = Pick<
  CloudFeatures,
  'posthogProjectToken' | 'posthogApiHost' | 'telemetryDisabledEvents'
>

export function resolveCloudTelemetryConfig(
  options: Pick<ResolveFirebaseIdentityOptions, 'cloudBaseUrl' | 'timeoutMs'>,
): Promise<CloudTelemetryConfig> {
  return resolveCloudFeatures(options.cloudBaseUrl, options.timeoutMs).then(
    ({ posthogProjectToken, posthogApiHost, telemetryDisabledEvents }) => ({
      posthogProjectToken,
      posthogApiHost,
      telemetryDisabledEvents,
    }),
  )
}

export function resolveWebSessionProbe(
  options: Pick<ResolveFirebaseIdentityOptions, 'cloudBaseUrl' | 'timeoutMs'>,
): Promise<boolean> {
  return resolveCloudFeatures(options.cloudBaseUrl, options.timeoutMs).then(
    ({ webSessionProbe }) => webSessionProbe === true,
  )
}

export function resolveSsoEnabled(
  options: Pick<ResolveFirebaseIdentityOptions, 'cloudBaseUrl' | 'timeoutMs'>,
): Promise<boolean> {
  return resolveCloudFeatures(options.cloudBaseUrl, options.timeoutMs).then(
    ({ ssoEnabled }) => ssoEnabled === true,
  )
}
