import { createFirebaseIdentity } from '@comfyorg/account-core/firebase'
import type { FirebaseOptions } from 'firebase/app'
import {
  browserLocalPersistence,
  browserSessionPersistence,
  indexedDBLocalPersistence,
} from 'firebase/auth'

import { SafeStorage } from '@/base/storage/safeStorage'
import { getFirebaseConfig } from '@/platform/auth/config/firebase'
import { useRemoteConfigStore } from '@/platform/remoteConfig/remoteConfigStore'

class FirebaseBeforeRemoteConfigError extends Error {
  constructor() {
    super(
      'Firebase resolved before remote config loaded: initialize() belongs after the startup/remote-config phase',
    )
    this.name = 'FirebaseBeforeRemoteConfigError'
  }
}

function loadedFirebaseConfig() {
  if (useRemoteConfigStore().loadState === 'unloaded') {
    throw new FirebaseBeforeRemoteConfigError()
  }
  return getFirebaseConfig()
}

const APP_NAME = '[DEFAULT]'

const localStorageFirst = [
  browserLocalPersistence,
  indexedDBLocalPersistence,
  browserSessionPersistence,
]
const indexedDBFirst = [
  indexedDBLocalPersistence,
  browserLocalPersistence,
  browserSessionPersistence,
]

/**
 * The session stays in the store that holds it: a session already in
 * localStorage keeps localStorage first, so no open tab's session is moved
 * and sign-out stays on one store. Anything else, including every new
 * sign-in, goes to IndexedDB, which a full localStorage cannot block.
 */
function authPersistenceFor({ apiKey }: FirebaseOptions) {
  const storage = new SafeStorage(['localStorage'])
  const userKey = `firebase:authUser:${apiKey}:${APP_NAME}`
  return storage.isPersistent && storage.getItem(userKey) !== null
    ? localStorageFirst
    : indexedDBFirst
}

export const firebaseIdentity = createFirebaseIdentity({
  options: loadedFirebaseConfig,
  appName: APP_NAME,
  persistenceFor: authPersistenceFor,
  watchPopupSignIn: true,
})
