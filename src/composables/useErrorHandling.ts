import { useToast } from '@/components/ui/toast/toastStore'
import { t } from '@/i18n'

export interface ErrorRecoveryStrategy<
  TArgs extends unknown[] = unknown[],
  TReturn = unknown,
> {
  shouldHandle: (error: unknown) => boolean

  recover: (
    error: unknown,
    retry: (...args: TArgs) => Promise<TReturn> | TReturn,
    args: TArgs,
  ) => Promise<void>
}

export function useErrorHandling() {
  const toast = useToast()
  const toastErrorHandler = (error: unknown) => {
    const isNetworkError =
      error instanceof TypeError &&
      /failed to fetch|networkerror|load failed/i.test(error.message)
    const message = isNetworkError
      ? t('g.disconnectedFromBackend')
      : error instanceof Error
        ? error.message
        : t('g.unknownError')
    toast.error(t('g.error'), { description: message })
    console.error(error)
  }

  const wrapWithErrorHandling =
    <TArgs extends unknown[], TReturn>(
      action: (...args: TArgs) => TReturn,
      errorHandler?: (error: unknown) => void,
      finallyHandler?: () => void,
    ) =>
    (...args: TArgs): TReturn | undefined => {
      try {
        return action(...args)
      } catch (e) {
        ;(errorHandler ?? toastErrorHandler)(e)
      } finally {
        finallyHandler?.()
      }
    }

  const wrapWithErrorHandlingAsync =
    <TArgs extends unknown[], TReturn>(
      action: (...args: TArgs) => Promise<TReturn> | TReturn,
      errorHandler?: (error: unknown) => void,
      finallyHandler?: () => void,
      recoveryStrategies: ErrorRecoveryStrategy<TArgs, TReturn>[] = [],
    ) =>
    async (...args: TArgs): Promise<TReturn | undefined> => {
      try {
        return await action(...args)
      } catch (e) {
        for (const strategy of recoveryStrategies) {
          if (strategy.shouldHandle(e)) {
            try {
              await strategy.recover(e, action, args)
              return
            } catch (recoveryError) {
              console.error('Recovery strategy failed:', recoveryError)
            }
          }
        }

        ;(errorHandler ?? toastErrorHandler)(e)
      } finally {
        finallyHandler?.()
      }
    }

  return {
    wrapWithErrorHandling,
    wrapWithErrorHandlingAsync,
    toastErrorHandler,
  }
}
