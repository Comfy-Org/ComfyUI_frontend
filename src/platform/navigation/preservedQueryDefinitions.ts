import { PRESERVED_QUERY_NAMESPACES } from '@/platform/navigation/preservedQueryNamespaces'
import type { PreservedQueryDefinition } from '@/platform/navigation/preservedQueryTracker'

/**
 * What the router stashes before a navigation drops the query, so a deep link
 * survives the sign-in and onboarding redirects. A namespace that only appears
 * in `PRESERVED_QUERY_NAMESPACES` is never captured: hydrating it later finds
 * an empty stash and the intent is lost, so a loader that hydrates a namespace
 * belongs in this list too.
 */
export const PRESERVED_QUERY_DEFINITIONS: PreservedQueryDefinition[] = [
  {
    namespace: PRESERVED_QUERY_NAMESPACES.WORKFLOW_ID,
    keys: ['workflowId'],
    rejectRepeated: true,
    markEmpty: true,
  },
  {
    namespace: PRESERVED_QUERY_NAMESPACES.TEMPLATE,
    keys: [
      'template',
      'source',
      'mode',
      'search_id',
      'search_session_id',
      'open_source',
    ],
    requiredKey: 'template',
  },
  {
    namespace: PRESERVED_QUERY_NAMESPACES.SHARE,
    keys: ['share'],
  },
  {
    namespace: PRESERVED_QUERY_NAMESPACES.INVITE,
    keys: ['invite'],
  },
  {
    namespace: PRESERVED_QUERY_NAMESPACES.CREATE_WORKSPACE,
    keys: ['create_workspace'],
  },
  {
    namespace: PRESERVED_QUERY_NAMESPACES.OAUTH,
    keys: ['oauth_request_id'],
  },
  {
    namespace: PRESERVED_QUERY_NAMESPACES.PRICING,
    keys: ['pricing', 'stop', 'cycle'],
    requiredKey: 'pricing',
  },
  {
    namespace: PRESERVED_QUERY_NAMESPACES.TOPUP,
    keys: ['topup'],
  },
  {
    namespace: PRESERVED_QUERY_NAMESPACES.SETTINGS,
    keys: ['settings'],
  },
  {
    namespace: PRESERVED_QUERY_NAMESPACES.ASSETS,
    keys: ['assets'],
  },
  {
    namespace: PRESERVED_QUERY_NAMESPACES.ASSET,
    keys: ['asset'],
    rejectRepeated: true,
  },
  {
    namespace: PRESERVED_QUERY_NAMESPACES.DESKTOP_LOGIN,
    keys: ['desktop_login_code'],
    stripAfterCapture: true,
  },
  {
    namespace: PRESERVED_QUERY_NAMESPACES.WORKSPACE,
    keys: ['workspace'],
    rejectRepeated: true,
    markEmpty: true,
  },
  {
    namespace: PRESERVED_QUERY_NAMESPACES.PROJECT,
    keys: ['project', 'workflowId'],
    requiredKey: 'project',
    rejectRepeated: true,
    markEmpty: true,
  },
  {
    namespace: PRESERVED_QUERY_NAMESPACES.DEPLOYMENT,
    keys: ['deployment'],
    rejectRepeated: true,
  },
  {
    namespace: PRESERVED_QUERY_NAMESPACES.WORKFLOWS,
    keys: ['workflows'],
    rejectRepeated: true,
  },
  {
    namespace: PRESERVED_QUERY_NAMESPACES.LOCAL_HANDOFF,
    keys: ['from_local'],
  },
  {
    namespace: PRESERVED_QUERY_NAMESPACES.AGENT_PROMPT,
    keys: ['agent_prompt'],
  },
]
