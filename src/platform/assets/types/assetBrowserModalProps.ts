import type { AssetItem } from '@comfyorg/assets-core/schema'

/** The node widget an asset browser was opened from to pick a model. */
export interface AssetPickTarget {
  nodeId: string
  nodeTitle?: string
  widgetName: string
}

export interface AssetBrowserModalProps {
  nodeType?: string
  pickingFor?: AssetPickTarget
  assetType?: string
  onSelect?: (asset: AssetItem) => void
  onClose?: () => void
  showLeftPanel?: boolean
  title?: string
  overrideAssets?: AssetItem[]
}
