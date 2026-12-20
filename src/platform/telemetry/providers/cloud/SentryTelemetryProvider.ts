import { addBreadcrumb, setContext, setUser } from '@sentry/vue'

import { useCurrentUser } from '@/platform/auth/composables/useCurrentUser'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'

import type {
  AuthMetadata,
  ExecutionErrorMetadata,
  FetchStatusRetryMetadata,
  ExecutionSuccessMetadata,
  NodeAddedMetadata,
  ShellLayoutMetadata,
  TelemetryProvider,
} from '@comfyorg/telemetry/types'
import { getExecutionContext } from '@/platform/telemetry/utils/getExecutionContext'

export class SentryTelemetryProvider implements TelemetryProvider {
  private shellLayout: ShellLayoutMetadata | null = null
  private isWatchingLogout = false

  trackAuth({ user_id }: AuthMetadata): void {
    this.setUser(user_id)
  }

  trackUserLoggedIn(): void {
    this.setUser(useCurrentUser().resolvedUserInfo.value?.id)
  }

  trackShellLayout(metadata: ShellLayoutMetadata): void {
    this.shellLayout = metadata
    this.updateAppContext()
  }

  trackFetchStatusRetry(metadata: FetchStatusRetryMetadata): void {
    addBreadcrumb({
      category: 'fetch.status_retry',
      message: metadata.outcome,
      level: metadata.outcome === 'recovered' ? 'info' : 'warning',
      data: { ...metadata },
    })
  }

  trackNodeAdded({ node_type, source }: NodeAddedMetadata): void {
    addBreadcrumb({
      category: 'workflow',
      message: 'node_added',
      level: 'info',
      data: { node_type, source },
    })
  }

  trackWorkflowExecution(): void {
    addBreadcrumb({
      category: 'workflow.execution',
      message: 'started',
      level: 'info',
    })
    setContext('Workflow Execution', { status: 'running' })
    this.updateAppContext()
  }

  trackExecutionError({ nodeType }: ExecutionErrorMetadata): void {
    const data = nodeType ? { node_type: nodeType } : undefined
    addBreadcrumb({
      category: 'workflow.execution',
      message: 'failed',
      level: 'error',
      data,
    })
    setContext('Workflow Execution', {
      status: 'failure',
      ...data,
    })
    this.updateAppContext()
  }

  trackExecutionSuccess(_metadata: ExecutionSuccessMetadata): void {
    addBreadcrumb({
      category: 'workflow.execution',
      message: 'succeeded',
      level: 'info',
    })
    setContext('Workflow Execution', { status: 'success' })
    this.updateAppContext()
  }

  private setUser(userId: string | undefined): void {
    if (!userId) return

    setUser({ id: userId })
    this.watchForLogout()
  }

  private watchForLogout(): void {
    if (this.isWatchingLogout) return

    this.isWatchingLogout = true
    useCurrentUser().onUserLogout(() => {
      setUser(null)
    })
  }

  private updateAppContext(): void {
    const {
      is_template,
      custom_node_count,
      api_node_count,
      toolkit_node_count,
      subgraph_count,
      total_node_count,
      has_api_nodes,
      has_toolkit_nodes,
    } = getExecutionContext()
    const activeWorkflow = useWorkflowStore().activeWorkflow

    setContext('ComfyUI App State', {
      ...this.shellLayout,
      workflow_is_modified: activeWorkflow?.isModified ?? false,
      is_template,
      custom_node_count,
      api_node_count,
      toolkit_node_count,
      subgraph_count,
      total_node_count,
      has_api_nodes,
      has_toolkit_nodes,
    })
  }
}
