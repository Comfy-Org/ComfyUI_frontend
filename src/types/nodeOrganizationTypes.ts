import type { ComfyNodeDefImpl } from '@/core/graph/nodeDef/ComfyNodeDefImpl'
import type {
  RenderedTreeExplorerNode,
  TreeNode,
} from '@/types/treeExplorerTypes'

export type GroupingStrategyId = 'category' | 'module' | 'source'
export type SortingStrategyId = 'original' | 'alphabetical'
export type TabId = 'essentials' | 'all' | 'blueprints'

type I18nKey = string

export interface NodeGroupingStrategy {
  id: string
  label: I18nKey
  icon: string
  description?: I18nKey
  getNodePath: (nodeDef: ComfyNodeDefImpl) => string[]
}

export interface NodeSortStrategy {
  id: string
  label: I18nKey
  icon: string
  description?: I18nKey
  compare: (a: ComfyNodeDefImpl, b: ComfyNodeDefImpl) => number
}

export interface NodeOrganizationOptions {
  groupBy?: string
  sortBy?: string
}

export type NodeCategoryId =
  | 'blueprints'
  | 'comfyNodes'
  | 'extensions'
  | 'partnerNodes'

export const NODE_CATEGORY_LABELS: Record<NodeCategoryId, string> = {
  blueprints: 'sideToolbar.nodeLibraryTab.sections.subgraphBlueprints',
  comfyNodes: 'sideToolbar.nodeLibraryTab.sections.comfyNodes',
  extensions: 'sideToolbar.nodeLibraryTab.sections.extensions',
  partnerNodes: 'sideToolbar.nodeLibraryTab.sections.partnerNodes',
}

export interface NodeLibrarySection<T = unknown> {
  category?: NodeCategoryId
  title?: string
  root: RenderedTreeExplorerNode<T>
}

export interface NodeSection {
  tree: TreeNode<ComfyNodeDefImpl>
  category?: NodeCategoryId
  title?: string
}
