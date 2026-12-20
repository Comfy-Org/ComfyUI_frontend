import type { Component } from 'vue'

import type { LGraphNode } from '@comfyorg/graph-model/entityRegistry'
import type { IBaseWidget, IWidgetOptions } from '@comfyorg/graph-model/widgets'
import type { InputSpec } from '@comfyorg/object-info-parser/schemas/nodeDefSchemaV2'

export interface BaseDOMWidget<
  V extends object | string = object | string,
> extends IBaseWidget<V, string, DOMWidgetOptions<V>> {
  type: string
  options: DOMWidgetOptions<V>
  value: V
  callback?: (value: V) => void

  readonly id: string
  readonly node: LGraphNode
  isVisible(): boolean
  margin: number
}

export interface DOMWidget<
  T extends HTMLElement,
  V extends object | string,
> extends BaseDOMWidget<V> {
  element: T
  /** @deprecated Use {@link element} instead. */
  inputEl?: T
}

export type ComponentWidgetCustomProps = Record<string, unknown>

export interface ComponentWidget<
  V extends object | string,
  P extends ComponentWidgetCustomProps = ComponentWidgetCustomProps,
> extends BaseDOMWidget<V> {
  readonly component: Component
  readonly inputSpec: InputSpec
  readonly props?: P
}

export interface DOMWidgetOptions<
  V extends object | string,
> extends IWidgetOptions {
  vueNodeRenderer?: 'dom' | 'native'
  /**
   * Whether to render a placeholder rectangle when zoomed out.
   */
  hideOnZoom?: boolean
  selectOn?: string[]
  onHide?: (widget: BaseDOMWidget<V>) => void
  getValue?: () => V
  setValue?: (value: V) => void
  getMinHeight?: () => number
  getMaxHeight?: () => number
  getHeight?: () => string | number
  onDraw?: (widget: BaseDOMWidget<V>) => void
  margin?: number
  /**
   * @deprecated Use `afterResize` instead. Now it fires after resize happens.
   */
  beforeResize?: (this: BaseDOMWidget<V>, node: LGraphNode) => void
  afterResize?: (this: BaseDOMWidget<V>, node: LGraphNode) => void
}
