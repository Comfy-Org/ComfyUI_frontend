import type {
  AxiosAdapter,
  AxiosResponse,
  InternalAxiosRequestConfig
} from 'axios'
import axios, { AxiosError } from 'axios'

import {
  combineAbortSignals,
  createTimeoutSignal
} from '@comfyorg/api-client/abortSignal'
import type { WebSessionSend } from '@comfyorg/api-client/webSessionFetch'

function requestHeaders({ headers }: InternalAxiosRequestConfig): Headers {
  const result = new Headers()
  for (const [name, value] of Object.entries(headers.toJSON(true))) {
    if (typeof value === 'string') result.set(name, value)
  }
  return result
}

function requestSignal({
  signal,
  timeout
}: InternalAxiosRequestConfig): AbortSignal {
  const signals: AbortSignal[] = []
  if (signal instanceof AbortSignal) signals.push(signal)
  if (timeout) signals.push(createTimeoutSignal(timeout))
  return combineAbortSignals(signals)
}

function statusError(
  config: InternalAxiosRequestConfig,
  response: AxiosResponse<string>
): AxiosError {
  return new AxiosError(
    `Request failed with status code ${response.status}`,
    response.status >= 500
      ? AxiosError.ERR_BAD_RESPONSE
      : AxiosError.ERR_BAD_REQUEST,
    config,
    undefined,
    response
  )
}

/**
 * Maps a failure before a status is known (sending, or reading the body) to
 * an AxiosError without a response, so callers see a timeout or network
 * error instead of a raw DOMException or TypeError.
 */
function requestError(
  error: unknown,
  signal: AbortSignal,
  config: InternalAxiosRequestConfig
): AxiosError {
  return AxiosError.from(
    error,
    signal.aborted
      ? signal.reason instanceof DOMException &&
        signal.reason.name === 'TimeoutError'
        ? AxiosError.ETIMEDOUT
        : AxiosError.ERR_CANCELED
      : AxiosError.ERR_NETWORK,
    config
  )
}

export function createWebSessionAdapter(send: WebSessionSend): AxiosAdapter {
  return async (config) => {
    const signal = requestSignal(config)
    let response: Response
    let data: string
    try {
      response = await send(axios.getUri(config), {
        method: config.method?.toUpperCase(),
        headers: requestHeaders(config),
        body: config.data,
        signal
      })
      data = await response.text()
    } catch (error) {
      throw requestError(error, signal, config)
    }

    const result: AxiosResponse<string> = {
      data,
      status: response.status,
      statusText: response.statusText,
      headers: Object.fromEntries(response.headers),
      config
    }
    if (config.validateStatus?.(result.status) === false) {
      throw statusError(config, result)
    }
    return result
  }
}
