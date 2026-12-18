import type { ComfyNodeDef as ComfyNodeDefV2 } from '@comfyorg/object-info-parser/schemas/nodeDefSchemaV2'
import type { ComfyNodeDef as ComfyNodeDefV1 } from '@comfyorg/object-info-parser'

import type { LGraphNode } from '@comfyorg/graph-model/entityRegistry'
import type {
  NODE_CREATION_GRAPH_FACTORY,
  NodeConstructionCapability
} from '@/lib/litegraph/src/nodeConstruction'
import type { SizeTuple as Size } from '@comfyorg/shared-frontend-utils/geometry'
import type { RenderShape, TitleMode } from '@comfyorg/graph-model/globalEnums'

export interface LGraphNodeConstructor<T extends LGraphNode = LGraphNode> {
  new (title: string, type?: string): T

  [NODE_CREATION_GRAPH_FACTORY]?: NodeConstructionCapability
  title?: string
  desc?: string
  priority?: number
  type?: string // TODO: to be, or not to be--that is the question
  size?: Size
  min_height?: number
  slot_start_y?: number
  widgets_info?: Record<string, unknown>
  collapsable?: boolean
  /** The node's widget values are content the user wrote, which a load restores only while they are saved. */
  widgetsHoldUserContent?: boolean
  color?: string
  bgcolor?: string
  shape?: RenderShape
  title_mode?: TitleMode
  title_color?: string
  title_text_color?: string
  keepAllLinksOnBypass: boolean
  resizeHandleSize?: number
  resizeEdgeSize?: number

  comfyClass?: string
  nodeData?: ComfyNodeDefV1 & ComfyNodeDefV2 & { [key: symbol]: unknown }
  category?: string
}
