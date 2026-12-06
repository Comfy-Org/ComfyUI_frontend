import type { DocOpsResultData } from '@comfyorg/ingest-types'

export type DocOp = { op_id: string; actor: string } & Record<string, unknown>

type DocIdentity = Pick<DocOpsResultData, 'v' | 'workflow_id'>

export type PendingIngestClientDocFrame =
  | {
      type: 'doc_subscribe'
      data: DocIdentity & {
        state_vector_b64: string
        known_lineage_seq: number
        supports_reseed: boolean
        schema_version: number
      }
    }
  | { type: 'doc_unsubscribe'; data: DocIdentity }
  | {
      type: 'doc_ops'
      data: DocIdentity & { tab: string; ops: readonly DocOp[] }
    }
  | {
      type: 'doc_reseed'
      data: DocIdentity & {
        expected_seq: number
        workflow: Record<string, unknown>
      }
    }
