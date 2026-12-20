import type { LGraphNode } from '@comfyorg/graph-model/entityRegistry'

import type { IContextMenuValue } from './contextMenu'
import type { TWidgetValue } from '@comfyorg/graph-model/widgets'

export type PanelWidgetCallback = (
  name: string | undefined,
  value: TWidgetValue,
  options: PanelWidgetOptions,
) => void

export interface PanelWidgetOptions {
  label?: string
  type?: string
  widget?: string
  values?:
    | Array<string | IContextMenuValue | null>
    | Record<string, TWidgetValue>
  callback?: PanelWidgetCallback
}

export interface PanelButton extends HTMLButtonElement {
  options?: unknown
}

export interface PanelWidget extends HTMLDivElement {
  options?: PanelWidgetOptions
  value?: TWidgetValue
}

/** A dialog panel created by LGraphCanvas.createPanel(). */
export interface Panel extends HTMLDivElement {
  header: HTMLElement
  title_element: HTMLSpanElement
  content: HTMLDivElement
  alt_content: HTMLDivElement
  footer: HTMLDivElement
  node?: LGraphNode
  onOpen?: () => void
  onClose?: () => void
  close(): void
  toggleAltContent(force?: boolean): void
  toggleFooterVisibility(force?: boolean): void
  clear(): void
  addHTML(code: string, classname?: string, on_footer?: boolean): HTMLDivElement
  addButton(name: string, callback: () => void, options?: unknown): PanelButton
  addSeparator(): void
  addWidget(
    type: string,
    name: string,
    value: TWidgetValue,
    options?: PanelWidgetOptions,
    callback?: PanelWidgetCallback,
  ): PanelWidget
  inner_showCodePad?(property: string): void
}
