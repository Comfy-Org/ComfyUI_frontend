import { reportError } from '@comfyorg/telemetry/reportError'
import type { UserCredential } from 'firebase/auth'
import { onScopeDispose } from 'vue'

import { useAuthActions } from '@/platform/auth/composables/useAuthActions'
import type { SocialSignInOptions } from '@/platform/auth/stores/authStore'

type SocialSignIn = (
  options?: SocialSignInOptions,
) => Promise<UserCredential | undefined>

export function useSocialSignIn(options: {
  isNewUser: () => boolean | undefined
  onSignedIn: (credential: UserCredential) => void | Promise<void>
}) {
  const authActions = useAuthActions()
  let alive = true
  onScopeDispose(() => {
    alive = false
  })
  let latest = 0

  async function signInWith(
    provider: SocialSignIn,
    resumed?: Promise<UserCredential>,
  ): Promise<void> {
    const attempt = ++latest
    const wanted = () => alive && attempt === latest
    const signedIn = await provider({
      isNewUser: options.isNewUser(),
      resumed,
      popup: {
        onResumed: (credential) => {
          signInWith(provider, credential).catch((error: unknown) =>
            reportError(error, {
              surface: 'auth',
              errorType: 'auth_late_sign_in_failed',
            }),
          )
        },
        keepLateResult: wanted,
      },
    })
    if (signedIn && wanted()) await options.onSignedIn(signedIn)
  }

  return {
    signInWithGoogle: () => signInWith(authActions.signInWithGoogle),
    signInWithGithub: () => signInWith(authActions.signInWithGithub),
  }
}
