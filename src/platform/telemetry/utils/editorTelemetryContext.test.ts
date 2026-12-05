import { afterEach, describe, expect, it } from 'vitest'

import type { EditorTelemetryContext } from './editorTelemetryContext'
import {
  provideEditorTelemetryContext,
  readEditorTelemetryContext
} from './editorTelemetryContext'

const editorContext: EditorTelemetryContext = {
  executionContext: () => ({
    is_template: false,
    custom_node_count: 0,
    api_node_count: 0,
    toolkit_node_count: 0,
    subgraph_count: 0,
    total_node_count: 0,
    has_api_nodes: false,
    api_node_names: [],
    has_toolkit_nodes: false,
    toolkit_node_names: []
  }),
  isActiveWorkflowModified: () => false
}

describe('editorTelemetryContext', () => {
  afterEach(() => provideEditorTelemetryContext(undefined))

  it('is empty until the editor supplies it', () => {
    expect(readEditorTelemetryContext()).toBeUndefined()

    provideEditorTelemetryContext(editorContext)

    expect(readEditorTelemetryContext()).toBe(editorContext)
  })
})
