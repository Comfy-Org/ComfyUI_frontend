import 'axios'

declare module 'axios' {
  interface AxiosRequestConfig {
    /** Latches the single reactive 401 retry, so a replayed request cannot re-mint again. */
    __unifiedRetried?: boolean
    /** Exempts a deliberately Firebase-authed request from the unified re-mint. */
    __skipUnifiedRemint?: boolean
  }
}
