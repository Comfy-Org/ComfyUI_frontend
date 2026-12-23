import type { AssetItem } from '@comfyorg/assets-core/schema'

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
