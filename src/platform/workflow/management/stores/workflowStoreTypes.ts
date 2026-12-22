import type { LGraphNode, Subgraph } from '@/lib/litegraph/src/litegraph'
import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'
import type {
  NodeExecutionId,
  NodeLocatorId,
} from '@comfyorg/graph-model/nodeIdentification'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { RootGraphId } from '@comfyorg/graph-model/graphScopeId'

import type {
  ChangeTrackerConstructor,
  ComfyWorkflow,
  LoadedComfyWorkflow,
} from './comfyWorkflow'

export type WorkflowRenameResult = boolean | 'bookmarks-not-updated'

export interface WorkflowStore {
  provideChangeTracker: (tracker: ChangeTrackerConstructor) => void
  activeWorkflow: LoadedComfyWorkflow | null
  attachWorkflow: (workflow: ComfyWorkflow, openIndex?: number) => void
  forkProjectWorkflow: (
    workflow: ComfyWorkflow,
    name: string,
  ) => Promise<ComfyWorkflow | null>
  isActive: (workflow: ComfyWorkflow) => boolean
  openWorkflows: ComfyWorkflow[]
  openedWorkflowIndexShift: (shift: number) => ComfyWorkflow | null
  getMostRecentWorkflow: () => ComfyWorkflow | null
  openWorkflow: (workflow: ComfyWorkflow) => Promise<LoadedComfyWorkflow>
  openWorkflowsInBackground: (paths: {
    left?: string[]
    right?: string[]
  }) => void
  isOpen: (workflow: ComfyWorkflow) => boolean
  isBusy: boolean
  closeWorkflow: (workflow: ComfyWorkflow) => Promise<void>
  createTemporary: (
    path?: string,
    workflowData?: ComfyWorkflowJSON,
  ) => ComfyWorkflow
  createNewTemporary: (
    path?: string,
    workflowData?: ComfyWorkflowJSON,
  ) => ComfyWorkflow
  isPathClaimable: (workflow: ComfyWorkflow, path: string) => boolean
  renameWorkflow: (
    workflow: ComfyWorkflow,
    newPath: string,
  ) => Promise<WorkflowRenameResult>
  /** `onFileRemoved` runs once the file is gone, before local cleanup. */
  deleteWorkflow: (
    workflow: ComfyWorkflow,
    options?: { onFileRemoved?: () => void },
  ) => Promise<boolean>
  saveAs: (existingWorkflow: ComfyWorkflow, path: string) => ComfyWorkflow
  saveWorkflow: (
    workflow: ComfyWorkflow,
    options?: { overwrite?: boolean },
  ) => Promise<void>

  workflows: ComfyWorkflow[]
  bookmarkedWorkflows: ComfyWorkflow[]
  persistedWorkflows: ComfyWorkflow[]
  modifiedWorkflows: ComfyWorkflow[]
  getWorkflowByPath: (path: string) => ComfyWorkflow | null
  syncWorkflows: (dir?: string) => Promise<void>
  isSyncLoading: boolean
  loadWorkflows: () => Promise<void>
  reorderWorkflows: (from: number, to: number) => void

  /**
   * `true` once startup has finished restoring the previous session's open
   * tabs, including unsaved drafts recreated from local storage. Until then,
   * a workflow with no open tab may simply not have been restored yet.
   */
  tabsRestored: boolean
  /** Called once startup tab restoration settles, including when startup fails first. */
  markTabsRestored: () => void

  /** `true` if any subgraph is currently being viewed. */
  isSubgraphActive: boolean
  activeSubgraph: Subgraph | undefined
  /** Updates the {@link subgraphNamePath} and {@link isSubgraphActive} values. */
  updateActiveGraph: () => void
  executionIdToCurrentId: (id: string) => string | undefined
  nodeIdToNodeLocatorId: (nodeId: NodeId, subgraph?: Subgraph) => NodeLocatorId
  nodeToNodeLocatorId: (node: LGraphNode) => NodeLocatorId
  nodeLocatorIdToNodeId: (locatorId: NodeLocatorId) => NodeId | null
  nodeLocatorIdToNode: (
    locatorId: NodeLocatorId,
    rootGraphId: RootGraphId,
  ) => LGraphNode | null
  nodeLocatorIdToNodeExecutionId: (
    locatorId: NodeLocatorId,
    targetSubgraph?: Subgraph,
  ) => NodeExecutionId | null
}

/** `reported`: the store already told the user, or the session ended. */
export type SyncWorkflowsOutcome =
  | 'synced'
  | 'superseded'
  | 'failed'
  | 'reported'
