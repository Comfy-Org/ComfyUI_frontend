import { createFirebaseIdentity } from '@comfyorg/account-core/firebase'
import { SafeStorage } from '@comfyorg/shared-frontend-utils/safeStorage'
import type { FirebaseOptions } from 'firebase/app'
import {
  browserLocalPersistence,
  browserSessionPersistence,
  indexedDBLocalPersistence,
} from 'firebase/auth'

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

const AUTH_RECORD_ROOM = 16 * 1024
const AUTH_ROOM_PROBE_KEY = '__comfy_auth_room_probe__'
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

function localStorageHasRoomForAuth(storage: SafeStorage): boolean {
  if (
    storage.setItem(AUTH_ROOM_PROBE_KEY, 'x'.repeat(AUTH_RECORD_ROOM)) !== 'ok'
  ) {
    return false
  }
  storage.removeItem(AUTH_ROOM_PROBE_KEY)
  return true
}

function authPersistenceFor({ apiKey }: FirebaseOptions) {
  const storage = new SafeStorage(['localStorage'])
  if (!storage.isPersistent) return localStorageFirst
  const userKey = `firebase:authUser:${apiKey}:${APP_NAME}`
  if (storage.getItem(userKey) !== null) return localStorageFirst
  return localStorageHasRoomForAuth(storage)
    ? localStorageFirst
    : indexedDBFirst
}

export const firebaseIdentity = createFirebaseIdentity({
  options: loadedFirebaseConfig,
  appName: APP_NAME,
  persistenceFor: authPersistenceFor,
  watchPopupSignIn: true,
})
