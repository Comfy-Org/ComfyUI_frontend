import { reportError } from '@comfyorg/telemetry/reportError'

/** Reports what a pack did wrong, or what the backend gave that a pack cannot use, as a warning kept out of Sentry. */
export function reportWarning(errorType: string, message: string): void {
  reportError(new Error(message), {
    errorType,
    surface: 'platform',
    level: 'warning',
    sentryMode: 'never'
  })
}
