import 'axios'

declare module 'axios' {
  interface AxiosRequestConfig {
    /** Sends once, skipping the shared 429/502/503/504 retry. */
    __skipStatusRetry?: boolean
  }
}
