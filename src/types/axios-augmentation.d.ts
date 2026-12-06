import 'axios'

declare module 'axios' {
  interface AxiosRequestConfig {
    __unifiedRetried?: boolean
    __skipUnifiedRemint?: boolean
    /** Sends once, skipping the shared 429/502/503/504 retry. */
    __skipStatusRetry?: boolean
  }
}
