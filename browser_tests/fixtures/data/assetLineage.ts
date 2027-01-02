import type { RawJobListItem } from '@comfyorg/api-client/jobs/jobTypes'
import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'
import type {
  Asset,
  AssetDownloadResponse,
  AssetLineageResponse,
  ErrorResponse,
  ExportDownloadUrlResponse,
  JobDetailResponse,
  TaskResponse,
} from '@comfyorg/ingest-types'

const JOB_ID = '7c1f1c52-3b0e-4c39-9b8e-0d5f3f1f7a01'
const EXPORT_TASK_ID = '7c1f1c52-3b0e-4c39-9b8e-0d5f3f1f7a02'
const EXPORT_NAME = '7c1f1c52-3b0e-4c39-9b8e-0d5f3f1f7a03.zip'

export const EXPORT_FILE_NAME = 'harbor-final-history.zip'

export const SOURCE_FILE: Asset = {
  id: '7c1f1c52-3b0e-4c39-9b8e-0d5f3f1f7a04',
  name: 'harbor-sketch.png',
  hash: `blake3:${'a'.repeat(64)}`,
  size: 2_048,
  mime_type: 'image/png',
  tags: ['input'],
  can_modify: true,
  created_at: '2026-12-01T09:00:00Z',
  updated_at: '2026-12-01T09:00:00Z',
}

export const GENERATED_FILE: Asset = {
  id: '7c1f1c52-3b0e-4c39-9b8e-0d5f3f1f7a05',
  name: 'harbor-final.png',
  hash: `blake3:${'b'.repeat(64)}`,
  size: 4_096,
  mime_type: 'image/png',
  tags: ['output'],
  job_id: JOB_ID,
  can_modify: true,
  created_at: '2026-12-02T09:00:00Z',
  updated_at: '2026-12-02T09:00:00Z',
}

export const SECOND_OUTPUT: Asset = {
  ...GENERATED_FILE,
  id: '7c1f1c52-3b0e-4c39-9b8e-0d5f3f1f7a09',
  name: 'harbor-upscaled.png',
  hash: `blake3:${'c'.repeat(64)}`,
  created_at: '2026-12-02T08:59:30Z',
}

export const OTHER_RUN_FILE: Asset = {
  ...SECOND_OUTPUT,
  id: '7c1f1c52-3b0e-4c39-9b8e-0d5f3f1f7a0a',
  name: 'harbor-night.png',
  job_id: '7c1f1c52-3b0e-4c39-9b8e-0d5f3f1f7a0b',
}

export const GENERATED_FILE_LINEAGE: AssetLineageResponse = {
  asset: {
    id: GENERATED_FILE.id,
    hash: `blake3:${'b'.repeat(64)}`,
    edit: null,
    sources: [],
    sources_truncated: false,
  },
  capture: {
    cloud_workflow_id: '7c1f1c52-3b0e-4c39-9b8e-0d5f3f1f7a06',
    workflow_version_id: '7c1f1c52-3b0e-4c39-9b8e-0d5f3f1f7a07',
    workflow_name: 'Harbor at dusk',
    version: 3,
    pin: 'verified',
    forked_from_version_id: null,
    forked_from_workflow_id: null,
  },
  job: {
    id: JOB_ID,
    status: 'completed',
    create_time: '2026-12-02T08:59:00Z',
    run_by: { id: 'user-harbor', name: 'Harbor Artist' },
  },
  inputs: [
    {
      node_id: '1',
      slot: 'image',
      item_index: 0,
      state: 'ok',
      reason: null,
      via: 'upload',
      match: 'digest',
      digest: `blake3:${'a'.repeat(64)}`,
      asset_id: SOURCE_FILE.id,
      slot_ref: null,
      truncated: false,
      groups: [
        {
          asset_ids: [SOURCE_FILE.id],
          count: 1,
          edit: null,
          sources: [],
          sources_truncated: false,
        },
      ],
    },
  ],
  inputs_recorded: true,
  inputs_complete: true,
  stored_graph: 'intact',
}

export const SOURCE_FILE_LINEAGE: AssetLineageResponse = {
  asset: {
    id: SOURCE_FILE.id,
    hash: `blake3:${'a'.repeat(64)}`,
    edit: null,
    sources: [],
    sources_truncated: false,
  },
  capture: null,
  job: null,
  inputs: [],
  inputs_recorded: false,
  inputs_complete: false,
  stored_graph: null,
}

export const WORKFLOW_NOTE = 'Harbor at dusk, warm light'

const GENERATED_FILE_WORKFLOW: ComfyWorkflowJSON = {
  id: '7c1f1c52-3b0e-4c39-9b8e-0d5f3f1f7a08',
  revision: 0,
  last_node_id: 1,
  last_link_id: 0,
  nodes: [
    {
      id: 1,
      type: 'Note',
      pos: [200, 200],
      size: [400, 200],
      flags: {},
      order: 0,
      mode: 0,
      inputs: [],
      outputs: [],
      properties: {},
      widgets_values: [WORKFLOW_NOTE],
    },
  ],
  links: [],
  groups: [],
  config: {},
  extra: {},
  version: 0.4,
}

const GENERATED_FILE_OUTPUT = {
  filename: `${'b'.repeat(64)}.png`,
  subfolder: '',
  type: 'output',
} as const

export const GENERATED_FILE_JOB: JobDetailResponse = {
  id: JOB_ID,
  status: 'completed',
  create_time: 1_796_201_940_000,
  update_time: 1_796_202_000_000,
  outputs_count: 1,
  outputs: {
    '9': { images: [{ ...GENERATED_FILE_OUTPUT, id: GENERATED_FILE.id }] },
  },
  workflow: {
    extra_data: { extra_pnginfo: { workflow: GENERATED_FILE_WORKFLOW } },
  },
}

export const GENERATED_FILE_JOB_ROW: RawJobListItem = {
  id: JOB_ID,
  status: 'completed',
  create_time: 1_796_201_940_000,
  execution_start_time: 1_796_201_940_000,
  execution_end_time: 1_796_202_000_000,
  outputs_count: 1,
  preview_output: {
    ...GENERATED_FILE_OUTPUT,
    nodeId: '9',
    mediaType: 'images',
    asset_id: GENERATED_FILE.id,
  },
}

export const EXPORT_STARTED: AssetDownloadResponse = {
  task_id: EXPORT_TASK_ID,
  status: 'created',
}

export const EXPORT_RUNNING: TaskResponse = {
  id: EXPORT_TASK_ID,
  idempotency_key: 'harbor-export',
  task_name: 'task:lineage_export',
  payload: {},
  status: 'running',
  create_time: '2026-12-02T10:00:00Z',
  update_time: '2026-12-02T10:00:01Z',
}

export const EXPORT_COMPLETED: TaskResponse = {
  ...EXPORT_RUNNING,
  status: 'completed',
  result: { export_name: EXPORT_NAME },
}

export const EXPORT_DOWNLOAD: ExportDownloadUrlResponse = {
  url: `https://exports.example.com/${EXPORT_NAME}`,
}

export const EXPORT_LIMIT_REACHED: ErrorResponse = {
  code: 'rate_limited',
  message: 'Hourly export limit reached',
}

export const HISTORY_UNAVAILABLE: ErrorResponse = {
  code: 'internal_error',
  message: 'Lineage lookup failed',
}
