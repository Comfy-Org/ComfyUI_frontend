import { widgetId } from '@comfyorg/graph-model/widgetId'
import type { WidgetId } from '@comfyorg/graph-model/widgetId'
import type { IBaseWidget } from '@comfyorg/graph-model/widgets'
import type { WidgetState } from '@comfyorg/graph-model/widgetState'
import { useWidgetValueStore } from '@comfyorg/graph-state/widgetValueStore'
import type { LGraphNode } from '@comfyorg/litegraph/litegraph'
import type { DOMWidgetOptions } from '@comfyorg/litegraph/types/domWidget'
import { defineDeprecatedProperty } from '@comfyorg/litegraph/utils/feedback'
import { resolveNodeRootGraphId } from '@comfyorg/litegraph/utils/widget'
import { isStringInputSpec } from '@comfyorg/object-info-parser/schemas/nodeDefSchemaV2'
import type { InputSpec } from '@comfyorg/object-info-parser/schemas/nodeDefSchemaV2'

import {
  bindMultilineTextareaWidget,
  createMultilineInputElement,
} from '@/renderer/extensions/vueNodes/widgets/utils/multilineTextarea'
import { useApp } from '@/scripts/appInstance'
import { isDOMWidget } from '@/scripts/domWidget'
import type { ComfyWidgetConstructorV2 } from '@/types/widgetConstructor'

function addMultilineWidget(
  node: LGraphNode,
  name: string,
  opts: { defaultVal: string; placeholder?: string },
) {
  const widgetStore = useWidgetValueStore()
  const inputEl = createMultilineInputElement(
    opts.defaultVal,
    opts.placeholder || name,
  )

  let owner: IBaseWidget | undefined
  let ownState: WidgetState | undefined
  function adoptOwnEntry():
    | { id: WidgetId; state: WidgetState | undefined }
    | undefined {
    owner ??= node.widgets?.find(
      (widget) => isDOMWidget(widget) && widget.element === inputEl,
    )
    const graphId = resolveNodeRootGraphId(
      node,
      useApp().rootGraphOrUndefined?.id,
    )
    if (!graphId) return undefined
    const id = widgetId(graphId, node.id, owner?.name ?? name)
    const state = widgetStore.getWidget(id)
    const listed = owner !== undefined && node.widgets?.includes(owner) === true
    const takenByAnother =
      !listed && ownState !== undefined && state !== ownState
    if (takenByAnother) return undefined
    ownState = state
    return { id, state }
  }

  const widgetOptions: DOMWidgetOptions<string> = {
    vueNodeRenderer: 'native',
    getValue(): string {
      const value = adoptOwnEntry()?.state?.value
      return typeof value === 'string' ? value : inputEl.value
    },
    setValue(v: string) {
      inputEl.value = v
      const entry = adoptOwnEntry()
      if (entry === undefined) return
      if (entry.state) {
        entry.state.value = v
        return
      }
      ownState = widgetStore.registerWidget(entry.id, {
        type: 'customtext',
        value: v,
        options: widgetOptions,
      })
    },
  }

  const widget = node.addDOMWidget(name, 'customtext', inputEl, widgetOptions)

  widget.element = inputEl

  /** @deprecated Use {@link widget.element} instead (renamed in PR #8594). */
  defineDeprecatedProperty(
    widget,
    'inputEl',
    'element',
    'widget.inputEl is deprecated. Use widget.element instead.',
  )
  widget.options.minNodeSize = [400, 200]

  bindMultilineTextareaWidget(widget, inputEl)

  return widget
}

export const useStringWidget = () => {
  const widgetConstructor: ComfyWidgetConstructorV2 = (
    node: LGraphNode,
    inputSpec: InputSpec,
  ) => {
    if (!isStringInputSpec(inputSpec)) {
      throw new Error(`Invalid input data: ${inputSpec}`)
    }

    const defaultVal = inputSpec.default ?? ''
    const multiline = inputSpec.multiline

    const widget = multiline
      ? addMultilineWidget(node, inputSpec.name, {
          defaultVal,
          placeholder: inputSpec.placeholder,
        })
      : node.addWidget('text', inputSpec.name, defaultVal, () => {}, {})

    if (typeof inputSpec.dynamicPrompts === 'boolean') {
      widget.dynamicPrompts = inputSpec.dynamicPrompts
    }

    return widget
  }

  return widgetConstructor
}
