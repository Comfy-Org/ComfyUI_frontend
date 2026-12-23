import {
  BILLING_WEB_RETURN_PARAMS,
  STRIPE_RETURN_PARAMS,
} from '@/platform/billing/subscription/utils/paymentReturnUrl'
import { PRESERVED_QUERY_NAMESPACES } from '@/platform/navigation/preservedQueryNamespaces'
import type { PreservedQueryDefinition } from '@/platform/navigation/preservedQueryTracker'
import { LOCAL_HANDOFF_PARAM } from '@/platform/openOnCloud/localHandoffProtocol'
import { WORKSPACE_SHELL_VERSION_PARAM } from '@/platform/telemetry/workspaceRunEntry'

export const URL_ACTION_QUERY_PARAMS = [
  'workspace',
  'project',
  'deployment',
  'workflows',
  'invite',
  'create_workspace',
  'pricing',
  'stop',
  'cycle',
  'topup',
  'settings',
  'assets',
  LOCAL_HANDOFF_PARAM,
  WORKSPACE_SHELL_VERSION_PARAM,
  ...STRIPE_RETURN_PARAMS,
  ...BILLING_WEB_RETURN_PARAMS,
]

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
    keys: ['template', 'source', 'mode'],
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
]
