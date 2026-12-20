import { api } from '@/scripts/api'

import type {
  TelemetryProvider,
  WorkflowImportMetadata,
} from '@comfyorg/telemetry/types'

export class ClickHouseTelemetryProvider implements TelemetryProvider {
  trackWorkflowImported(metadata: WorkflowImportMetadata): void {
    this.reportMissingNodes(metadata)
  }

  trackWorkflowOpened(metadata: WorkflowImportMetadata): void {
    this.reportMissingNodes(metadata)
  }

  private reportMissingNodes(metadata: WorkflowImportMetadata): void {
    if (metadata.missing_node_count <= 0) return

    api
      .fetchApi('/internal/cloud_analytics', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          event_name: 'node_missing',
          event_data: {
            missing_class_types: metadata.missing_node_types,
            missing_count: metadata.missing_node_count,
            source: metadata.open_source ?? 'unknown',
          },
        }),
      })
      .catch(() => {})
  }
}
