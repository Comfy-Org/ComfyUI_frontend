import { reportError } from '@comfyorg/telemetry/reportError'
import { until } from '@vueuse/core'
import { useRoute, useRouter } from 'vue-router'

import {
  clearPreservedQuery,
  hydratePreservedQuery,
  mergePreservedQueryIntoQuery,
} from '@/platform/navigation/preservedQueryManager'
import { PRESERVED_QUERY_NAMESPACES } from '@/platform/navigation/preservedQueryNamespaces'
import { useOpenAgentPanel } from '@/workbench/extensions/agent/composables/agent/useOpenAgentPanel'
import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'

const NAMESPACE = PRESERVED_QUERY_NAMESPACES.AGENT_PROMPT

/** The query param that opens the agent panel with its words in the composer. */
export const AGENT_PROMPT_PARAM = 'agent_prompt'

/** Longer prompts are cut to this many characters. */
const MAX_AGENT_PROMPT_CHARS = 2000

const GATE_SETTLE_TIMEOUT_MS = 30_000

function promptFrom(value: unknown): string {
  if (typeof value !== 'string') return ''
  return value
    .trim()
    .slice(0, MAX_AGENT_PROMPT_CHARS)
    .replace(/[\uD800-\uDBFF]$/, '')
    .trim()
}

/**
 * Opens the agent panel from an `?agent_prompt=` deep link, with the words in
 * the composer for the visitor to send, so app.comfy.org's Home search can
 * hand a typed request to the agent. Never sends it: a link must not spend
 * credits or act on a workflow without the visitor pressing send.
 *
 * Survives the login redirect via the preserved-query system. The param is
 * stripped straight away; the panel opens once the agent gate has settled,
 * and not at all when the agent is unavailable to this account.
 */
export function useAgentPromptUrlLoader() {
  const route = useRoute()
  const router = useRouter()
  const agentPanelStore = useAgentPanelStore()
  const agentPanel = useOpenAgentPanel('deep_link')

  async function openWithPrompt(prompt: string): Promise<boolean> {
    await until(() => agentPanelStore.gateSettled).toBe(true, {
      timeout: GATE_SETTLE_TIMEOUT_MS,
    })
    if (!agentPanelStore.enabled) return false
    return agentPanel.open(prompt)
  }

  /** Reads `?agent_prompt=`, strips it, and starts opening the panel.
   * Resolves once the strip has landed, without waiting for the panel. */
  async function loadAgentPromptFromUrl(): Promise<void> {
    hydratePreservedQuery(NAMESPACE)
    const query =
      mergePreservedQueryIntoQuery(NAMESPACE, route.query) ?? route.query
    if (!(AGENT_PROMPT_PARAM in query)) return

    const prompt = promptFrom(query[AGENT_PROMPT_PARAM])
    const cleanQuery = { ...query }
    delete cleanQuery[AGENT_PROMPT_PARAM]
    const stripped = router
      .replace({ query: cleanQuery })
      .catch((error: unknown) => {
        reportError(error, {
          surface: 'agent',
          errorType: 'failure_stripping_agent_prompt_param',
        })
      })
    clearPreservedQuery(NAMESPACE)

    if (prompt)
      void openWithPrompt(prompt).catch((error: unknown) => {
        reportError(error, {
          surface: 'agent',
          errorType: 'failure_opening_agent_from_prompt_link',
        })
      })

    await stripped
  }

  return { loadAgentPromptFromUrl }
}
