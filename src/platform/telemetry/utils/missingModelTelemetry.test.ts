import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useTelemetry } from '@comfyorg/telemetry'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useWorkflowTemplatesStore } from '@/platform/workflow/templates/repositories/workflowTemplatesStore'

import {
  getMissingModelsRunOnCloudAttribution,
  trackMissingModelsImpression,
  trackMissingModelsUserAction
} from './missingModelTelemetry'

vi.mock(import('@comfyorg/telemetry'))

describe('missingModelTelemetry', () => {
  beforeEach(() => {
    useWorkflowStore().activeWorkflow = null
    useWorkflowTemplatesStore().knownTemplateNames = new Set()
  })

  it('attaches active workflow_name, is_template, search_id, and search_session_id to impressions and actions', () => {
    useWorkflowTemplatesStore().knownTemplateNames = new Set(['flux-inpaint'])
    useWorkflowStore().activeWorkflow = fromPartial({
      filename: 'flux-inpaint',
      fullFilename: 'flux-inpaint.json',
      searchId: 'search-mm-1',
      searchSessionId: 'session-mm-1'
    })

    trackMissingModelsImpression({
      surface: 'error_panel',
      missingModelCount: 3,
      downloadableCount: 2,
      gatedCount: 1
    })
    trackMissingModelsUserAction({
      surface: 'error_panel',
      action: 'download_all',
      missingModelCount: 2
    })

    expect(useTelemetry()?.trackMissingModelsShown).toHaveBeenCalledWith({
      surface: 'error_panel',
      missing_model_count: 3,
      downloadable_count: 2,
      gated_count: 1,
      is_template: true,
      workflow_name: 'flux-inpaint',
      search_id: 'search-mm-1',
      search_session_id: 'session-mm-1'
    })
    expect(useTelemetry()?.trackMissingModelsAction).toHaveBeenCalledWith({
      surface: 'error_panel',
      action: 'download_all',
      missing_model_count: 2,
      is_template: true,
      workflow_name: 'flux-inpaint',
      search_id: 'search-mm-1',
      search_session_id: 'session-mm-1'
    })
    expect(getMissingModelsRunOnCloudAttribution()).toEqual({
      workflow_name: 'flux-inpaint',
      is_template: true,
      search_id: 'search-mm-1',
      search_session_id: 'session-mm-1'
    })
  })

  it('omits search_id when active workflow is a non-search load and skips zero-count impressions', () => {
    useWorkflowStore().activeWorkflow = fromPartial({
      filename: 'custom-graph',
      fullFilename: 'custom-graph.json'
    })

    trackMissingModelsImpression({
      surface: 'error_panel',
      missingModelCount: 0,
      downloadableCount: 0,
      gatedCount: 0
    })
    expect(useTelemetry()?.trackMissingModelsShown).not.toHaveBeenCalled()

    trackMissingModelsUserAction({
      surface: 'error_panel',
      action: 'download_single',
      modelDirectory: 'checkpoints',
      isGated: false
    })
    expect(useTelemetry()?.trackMissingModelsAction).toHaveBeenCalledWith({
      surface: 'error_panel',
      action: 'download_single',
      model_directory: 'checkpoints',
      is_gated: false,
      is_template: false,
      workflow_name: 'custom-graph'
    })
  })

  it('omits arbitrary path-valued modelDirectory to prevent file-path PII leakage', () => {
    useWorkflowStore().activeWorkflow = fromPartial({
      filename: 'custom-graph',
      fullFilename: 'custom-graph.json'
    })

    trackMissingModelsUserAction({
      surface: 'error_panel',
      action: 'copy_link',
      modelDirectory: '/home/alice/models'
    })

    expect(useTelemetry()?.trackMissingModelsAction).toHaveBeenCalledWith({
      surface: 'error_panel',
      action: 'copy_link',
      is_template: false,
      workflow_name: 'custom-graph'
    })
  })
})
