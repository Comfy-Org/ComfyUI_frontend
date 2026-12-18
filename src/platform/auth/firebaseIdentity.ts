import {
  browserLocalPersistence,
  browserSessionPersistence,
  indexedDBLocalPersistence
} from 'firebase/auth'

import { createFirebaseIdentity } from '@comfyorg/account-core/firebase'

import { SafeStorage } from '@/base/storage/safeStorage'
import { getFirebaseConfig } from '@/platform/auth/config/firebase'
import { useRemoteConfigStore } from '@/platform/remoteConfig/remoteConfigStore'

class FirebaseBeforeRemoteConfigError extends Error {
  constructor() {
    super(
      'Firebase resolved before remote config loaded: initialize() belongs after the startup/remote-config phase'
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

/** Room the signed-in user record needs in localStorage, with margin (records run 2-4 KB). */
const AUTH_RECORD_ROOM = 16 * 1024
const AUTH_ROOM_PROBE_KEY = '__comfy_auth_room_probe__'

/**
 * Whether localStorage can take Firebase's signed-in user record. A nearly
 * full localStorage still passes Firebase's one-character availability check,
 * yet refuses the record, and restoring the session then rejects Auth
 * initialization, so the page can never sign in. Unreadable storage counts as
 * room: Firebase's own check already skips it.
 */
function localStorageHasRoomForAuth(): boolean {
  const storage = new SafeStorage(['localStorage'])
  if (!storage.isPersistent) return true
  if (
    storage.setItem(AUTH_ROOM_PROBE_KEY, 'x'.repeat(AUTH_RECORD_ROOM)) !== 'ok'
  ) {
    return false
  }
  storage.removeItem(AUTH_ROOM_PROBE_KEY)
  return true
}

/**
 * `[DEFAULT]` keeps the session key persisted sign-ins and the e2e seed are
 * stored under. Firebase reads an existing user from every listed persistence
 * in order and migrates it into the first available one, so a session that
 * vuefire's IndexedDB default persisted (the e2e seed too) is restored and
 * settles in localStorage, where `setPersistence(auth, browserLocalPersistence)`
 * used to move it. When localStorage has no room for the record, IndexedDB
 * goes first for this page load: the session is restored into IndexedDB and
 * its localStorage copy removed, instead of Auth initialization failing.
 */
export const firebaseIdentity = createFirebaseIdentity({
  options: loadedFirebaseConfig,
  appName: '[DEFAULT]',
  persistence: localStorageHasRoomForAuth()
    ? [
        browserLocalPersistence,
        indexedDBLocalPersistence,
        browserSessionPersistence
      ]
    : [
        indexedDBLocalPersistence,
        browserLocalPersistence,
        browserSessionPersistence
      ],
  watchPopupSignIn: true
})
