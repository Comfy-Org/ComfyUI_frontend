import {
  browserLocalPersistence,
  browserSessionPersistence,
  indexedDBLocalPersistence
} from 'firebase/auth'

import { createFirebaseIdentity } from '@comfyorg/account-core/firebase'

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

export const firebaseIdentity = createFirebaseIdentity({
  options: loadedFirebaseConfig,
  appName: '[DEFAULT]',
  persistence: [
    browserLocalPersistence,
    indexedDBLocalPersistence,
    browserSessionPersistence
  ],
  watchPopupSignIn: true
})
