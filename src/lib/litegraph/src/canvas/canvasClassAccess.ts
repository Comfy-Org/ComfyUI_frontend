import type { ContextMenu } from '@comfyorg/graph-model/entityRegistry'
import type { ColorOption } from '@comfyorg/graph-model/interfaces'

import type { IContextMenuOptions } from '@/lib/litegraph/src/types/contextMenu'

interface CanvasClassAccess {
  [Symbol.hasInstance](value: unknown): boolean
  node_colors: Record<string, ColorOption>
  _measureText?: (text: string, fontStyle?: string) => number
  onShowPropertyEditor(
    item: { property?: 'title' | 'font_size' },
    options: IContextMenuOptions<string>,
    event: MouseEvent,
    menu: ContextMenu<string>,
    node: { title: string; font_size?: number },
  ): void
  onMenuNodeRemove(): void
}

export let canvasClass: CanvasClassAccess

export function provideCanvasClass(value: CanvasClassAccess): void {
  canvasClass = value
}
