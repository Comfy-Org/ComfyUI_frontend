import { effectScope, markRaw } from 'vue'
import type { App, Component } from 'vue'
import type { Pinia } from 'pinia'

import { flushProxyWidgetMigration } from '@/core/graph/subgraph/migration/proxyWidgetMigration'
import { autoExposeKnownPreviewNodes } from '@/core/graph/subgraph/promotionUtils'
import { attachLegacyUI } from '@/core/legacyUI/attachLegacyUI'
import { LGraph } from '@/lib/litegraph/src/litegraph'
import type { LocalAgentPanelPort } from '@/platform/openOnCloud/localAgentPanelPort'
import { provideEditorTelemetryContext } from '@/platform/telemetry/utils/editorTelemetryContext'
import { getExecutionContext } from '@/platform/telemetry/utils/getExecutionContext'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { AskAgentPortKey } from '@/platform/workflowErrors/askAgentPort'
import '@/scripts/app'
import { useApp } from '@/scripts/appInstance'
import { createExtensionDialogService } from '@/services/extensionDialogService'
import { useBootstrapStore } from '@/stores/bootstrapStore'
import { useWorkspaceStore } from '@/stores/workspaceStore'
import { createAskAgentPort } from '@/workbench/extensions/agent/composables/agent/createAskAgentPort'
import { useOpenAgentPanel } from '@/workbench/extensions/agent/composables/agent/useOpenAgentPanel'

import EditorRuntimeHost from './EditorRuntimeHost.vue'

export interface EditorRuntime {
  host: Component
  localAgentPanelPort?: LocalAgentPanelPort
}

function installSubgraphGraphHooks(): void {
  LGraph.proxyWidgetMigrationFlush = (hostNode, nodeData) =>
    flushProxyWidgetMigration({
      hostNode,
      hostWidgetValues: nodeData?.widgets_values
    })

  LGraph.autoExposePreviewNodes = (hostNode) =>
    autoExposeKnownPreviewNodes(hostNode)
}

/** Starts the graph editor's stores, legacy UI and extension surface on a running app. */
export function startEditorRuntime(app: App, pinia: Pinia): EditorRuntime {
  installSubgraphGraphHooks()

  void useBootstrapStore(pinia).startStoreBootstrap()

  const detachLegacyUI = attachLegacyUI()
  import.meta.hot?.dispose(detachLegacyUI)

  useApp().extensionManager = Object.assign(useWorkspaceStore(pinia), {
    dialog: markRaw(createExtensionDialogService())
  })
  app.provide(AskAgentPortKey, createAskAgentPort())
  provideEditorTelemetryContext({
    executionContext: getExecutionContext,
    isActiveWorkflowModified: () =>
      useWorkflowStore(pinia).activeWorkflow?.isModified ?? false
  })

  return {
    host: markRaw(EditorRuntimeHost),
    localAgentPanelPort: effectScope(true).run(() =>
      useOpenAgentPanel('cloud_button')
    )
  }
}
