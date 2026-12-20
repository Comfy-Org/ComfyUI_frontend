import { isPlainObject } from 'es-toolkit'

import type { ErrorResponse } from '@comfyorg/ingest-types'

export const UNKNOWN_ERROR_CODE = 'UNKNOWN_ERROR'

const MAX_RAW_MESSAGE_LENGTH = 500

const MARKUP_DOCUMENT = /^<[a-z!/]/i

const CODE_SHAPE = /^[A-Z][A-Z0-9_]*$/

function codeFromRecord(record: Record<PropertyKey, unknown>): string {
  const raw =
    record.code ??
    (typeof record.error === 'string' && CODE_SHAPE.test(record.error)
      ? record.error
      : undefined)
  return typeof raw === 'string' && raw !== '' ? raw : UNKNOWN_ERROR_CODE
}

function usableText(body: string, fallbackMessage: string): string {
  const trimmed = body.trim()
  const usable =
    trimmed !== '' &&
    trimmed.length <= MAX_RAW_MESSAGE_LENGTH &&
    !MARKUP_DOCUMENT.test(trimmed)
  return usable ? trimmed : fallbackMessage
}

export function errorResponseFromBody(
  body: unknown,
  fallbackMessage: string,
): ErrorResponse {
  if (typeof body === 'string') {
    return {
      code: UNKNOWN_ERROR_CODE,
      message: usableText(body, fallbackMessage),
    }
  }
  const record: Record<PropertyKey, unknown> = isPlainObject(body) ? body : {}
  const code = codeFromRecord(record)
  const message =
    typeof record.message === 'string' && record.message !== ''
      ? record.message
      : fallbackMessage
  const details = isPlainObject(record.details) ? record.details : undefined
  return details !== undefined ? { code, message, details } : { code, message }
}

function parseJsonOrText(text: string): unknown {
  if (text.trim() === '') return undefined
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

export async function parseErrorResponse(
  response: Response,
): Promise<ErrorResponse> {
  const fallbackMessage = response.statusText || `HTTP ${response.status}`
  const text = await response.text().catch((err: unknown) => {
    console.warn('parseErrorResponse: failed to read response body', err)
    return ''
  })
  return errorResponseFromBody(parseJsonOrText(text), fallbackMessage)
}
