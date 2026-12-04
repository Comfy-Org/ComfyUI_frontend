import type { ComputedRef, InjectionKey } from 'vue'

import type { MediaPreview } from '@/platform/assets/utils/mediaPreviewUtil'
import type { AssetKind } from '@/types/widgetTypes'

export interface FormDropdownItem {
  id: string
  name: string
  label?: string
  preview: MediaPreview
  is_immutable?: boolean
  base_models?: string[]
}

export interface SortOption<TId extends string = string> {
  id: TId
  name: string
  sorter: (ctx: { items: readonly FormDropdownItem[] }) => FormDropdownItem[]
}

export type LayoutMode = 'list' | 'grid' | 'list-small'

export type ThumbnailSize = 'compact' | 'standard' | 'large'

export interface FormDropdownInputProps {
  inputId?: string
  isOpen?: boolean
  placeholder?: string
  selectedItems: readonly FormDropdownItem[]
  maxSelectable: number
  uploadable: boolean
  disabled: boolean
  accept?: string
  isUploading?: boolean
}

export interface FormDropdownMenuItemProps {
  index: number
  selected: boolean
  candidate?: boolean
  preview: MediaPreview
  name: string
  label?: string
  layout?: LayoutMode
}

export const AssetKindKey: InjectionKey<ComputedRef<AssetKind | undefined>> =
  Symbol('assetKind')
