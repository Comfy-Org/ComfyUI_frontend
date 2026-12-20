import { until, useEventListener } from '@vueuse/core'
import { storeToRefs } from 'pinia'
import type { Ref } from 'vue'
import { onMounted, onScopeDispose, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import type {
  LogEntry,
  LogsWsMessage,
} from '@comfyorg/api-client/executionTypes'
import { api } from '@/scripts/api'
import { useExecutionStore } from '@/stores/executionStore'
import { useLogSubscriptionStore } from '@/stores/logSubscriptionStore'

type TerminalLike = {
  write: (data: string) => void
  reset: () => void
  scrollToBottom: () => void
}

export function useLogsTerminal(
  terminal: Readonly<Ref<TerminalLike | undefined>>,
) {
  const { t } = useI18n()
  const { setSubscribed } = useLogSubscriptionStore()
  const subscription = Symbol('logsTerminal')
  const errorMessage = ref('')
  const loading = ref(true)

  let mountController: AbortController | undefined
  let resyncController: AbortController | undefined

  const writeEntries = (entries: LogEntry[]) => {
    terminal.value?.write(entries.map((e) => e.m).join(''))
  }

  const resyncLogs = async () => {
    mountController?.abort()
    resyncController?.abort()
    const controller = new AbortController()
    resyncController = controller
    const { signal } = controller
    const isAborted = () => signal.aborted

    try {
      const logs = await api.getRawLogs()
      if (signal.aborted || !terminal.value) return
      terminal.value.reset()
      writeEntries(logs.entries)
      terminal.value.scrollToBottom()
      await setSubscribed(subscription, true)
      if (isAborted()) return
      errorMessage.value = ''
      loading.value = false
    } catch (err) {
      if (signal.aborted) return
      console.error('Error resyncing logs after reconnect', err)
      errorMessage.value = t('logsTerminal.resyncError')
    }
  }

  useEventListener(api, 'logs', (e: CustomEvent<LogsWsMessage>) => {
    writeEntries(e.detail.entries)
  })
  useEventListener(api, 'reconnected', () => {
    void resyncLogs()
  })

  onMounted(async () => {
    if (!terminal.value) await until(terminal).toBeTruthy()

    const controller = new AbortController()
    mountController = controller
    const { signal } = controller
    const isAborted = () => signal.aborted

    try {
      const logs = await api.getRawLogs()
      if (signal.aborted || !terminal.value) return
      writeEntries(logs.entries)
    } catch (err) {
      if (signal.aborted) return
      console.error('Error loading logs', err)
      errorMessage.value = t('logsTerminal.loadError')
      loading.value = false
      return
    }

    const { clientId } = storeToRefs(useExecutionStore())
    if (!clientId.value) await until(clientId).not.toBeNull()
    if (isAborted()) return

    try {
      await setSubscribed(subscription, true)
    } catch (err) {
      if (isAborted()) return
      console.error('Error subscribing to logs', err)
    }

    if (!isAborted()) loading.value = false
  })

  onScopeDispose(() => {
    mountController?.abort()
    resyncController?.abort()
    setSubscribed(subscription, false, Boolean(api.clientId)).catch((err) => {
      console.error('Error unsubscribing from logs', err)
    })
  })

  return { errorMessage, loading }
}
