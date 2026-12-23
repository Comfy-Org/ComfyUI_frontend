declare module 'algoliasearch/dist/lite/builds/browser' {
  import type {
    LiteClient,
    ClientOptions,
  } from 'algoliasearch/dist/lite/browser'

  export function liteClient(
    appId: string,
    apiKey: string,
    options?: ClientOptions,
  ): LiteClient

  export const apiClientVersion: string
}
