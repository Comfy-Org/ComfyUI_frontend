import { i18n, st, t } from '@/i18n'

import {
  budgetCapRefusalMessage,
  promptErrorNeedsGoogleSignIn,
  promptRefusalMessageKey,
} from './accountPreconditionRouting'
import type { ErrorResolveContext } from './catalogI18n'
import { translateCatalogMessage } from './catalogI18n'
import { GOOGLE_SIGN_IN_REQUIRED_CATALOG_ID } from './catalogIds'
import { resolveRuntimeCatalogCopy } from './runtimeErrorCopy'
import { resolveRuntimeCatalogMatch } from './runtimeErrorMatcher'
import type { ResolvedErrorMessage, RunErrorMessageSource } from './types'

// Resolves prompt-level errors and non-node-scoped failures before falling
// back to prompt-specific catalog keys.
const KNOWN_PROMPT_ERROR_TYPES = new Set([
  'prompt_no_outputs',
  'no_prompt',
  'server_error',
  'missing_node_type',
  'prompt_outputs_failed_validation',
  'agent_api_failed',
  'op_rejected',
  'prefix_abort',
  'guard_trip',
  'apply_failed',
])

function getPromptExceptionMessage(
  error: Extract<RunErrorMessageSource, { kind: 'prompt' }>['error'],
): string {
  const message = error.message.trim()
  const prefixedType = `${error.type}: `
  return message.startsWith(prefixedType)
    ? message.slice(prefixedType.length).trim()
    : message
}

/** A budget reset date as a short local date, such as "Dec 15". */
export function formatResetDate(resetsAt: string): string {
  return new Date(resetsAt).toLocaleDateString(i18n.global.locale.value, {
    month: 'short',
    day: 'numeric',
  })
}

function partialBatchLine(
  error: Extract<RunErrorMessageSource, { kind: 'prompt' }>['error'],
): string | undefined {
  if (!('batch_queued' in error) || !('batch_requested' in error))
    return undefined
  const { batch_queued: queued, batch_requested: requested } = error
  if (typeof queued !== 'number' || typeof requested !== 'number')
    return undefined
  return `${t('subscription.plansLink.budgetRefused.batchQueued', { queued, n: requested }, requested)} ${t('subscription.plansLink.budgetRefused.batchNotRun', { n: requested - queued })}`
}

function resolveCloudRefusal(error: unknown): ResolvedErrorMessage | undefined {
  if (promptErrorNeedsGoogleSignIn(error)) {
    return {
      catalogId: GOOGLE_SIGN_IN_REQUIRED_CATALOG_ID,
      displayTitle: t('subscription.plansLink.runRefusedGoogleSignInTitle'),
      displayMessage: t('subscription.plansLink.runRefusedGoogleSignIn'),
    }
  }

  const refusalMessageKey = promptRefusalMessageKey(error)
  if (refusalMessageKey) {
    return {
      displayTitle: t('subscription.plansLink.runRefusedTitle'),
      displayMessage: t(refusalMessageKey),
    }
  }
  return undefined
}

export function resolvePromptErrorMessage(
  error: Extract<RunErrorMessageSource, { kind: 'prompt' }>['error'],
  context: ErrorResolveContext,
): ResolvedErrorMessage {
  const budgetCapMessage = context.isCloud
    ? budgetCapRefusalMessage(error)
    : undefined
  if (budgetCapMessage) {
    const resetDate =
      budgetCapMessage.resetsAt === undefined
        ? undefined
        : formatResetDate(budgetCapMessage.resetsAt)
    const refusal = `${t(budgetCapMessage.key, { resetDate })} ${t('subscription.plansLink.budgetRefused.runningJobsMayStop')}`
    const batchLine = partialBatchLine(error)
    return {
      displayTitle: t('subscription.plansLink.runRefusedTitle'),
      displayMessage: batchLine ? `${batchLine}\n${refusal}` : refusal,
      toastUnclamped: true,
      ...(batchLine && { toastTitle: batchLine, toastMessage: refusal }),
    }
  }

  const refusal = context.isCloud ? resolveCloudRefusal(error) : undefined
  if (refusal) return refusal

  const promptExceptionMessage = getPromptExceptionMessage(error)
  const runtimeMatch = resolveRuntimeCatalogMatch({
    exceptionType: error.type,
    exceptionMessage: promptExceptionMessage,
  })
  if (runtimeMatch) {
    return resolveRuntimeCatalogCopy(
      runtimeMatch.catalogId,
      promptExceptionMessage || error.message,
      context,
      {
        includeToast: false,
        params: runtimeMatch.params,
        detailsFallback: runtimeMatch.detailsFallback,
      },
    )
  }

  if (!KNOWN_PROMPT_ERROR_TYPES.has(error.type)) return {}

  const errorTypeKey =
    error.type === 'server_error'
      ? context.isCloud
        ? 'server_error_cloud'
        : 'server_error_local'
      : error.type

  return {
    displayTitle: translateCatalogMessage(
      `errorCatalog.promptErrors.${errorTypeKey}.title`,
      error.message,
    ),
    displayMessage: st(
      `errorCatalog.promptErrors.${errorTypeKey}.desc`,
      error.message,
    ),
  }
}
