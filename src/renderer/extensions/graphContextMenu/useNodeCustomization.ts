import { useI18n } from 'vue-i18n'

import {
  nodeColorChoiceName,
  nodeColorChoices,
} from '@comfyorg/graph-model/nodeColorChoices'

import {
  LGraphCanvas,
  LGraphNode,
  LiteGraph,
  RenderShape,
  isColorable,
} from '@/lib/litegraph/src/litegraph'
import type { ColorOption as CanvasColorOption } from '@/lib/litegraph/src/litegraph'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'

import { useCanvasRefresh } from './useCanvasRefresh'

interface ColorOption {
  name: string
  localizedName: string
  value: string
  option: CanvasColorOption | null
}

interface ShapeOption {
  name: string
  localizedName: string
  value: RenderShape
}

export function useNodeCustomization() {
  const { t } = useI18n()
  const canvasStore = useCanvasStore()
  const canvasRefresh = useCanvasRefresh()

  const colorOptions: ColorOption[] = nodeColorChoices(
    LGraphCanvas.node_colors,
  ).map(({ name, option }) => ({
    name,
    localizedName: t(`color.${name}`),
    value: option?.bgcolor ?? LiteGraph.NODE_DEFAULT_BGCOLOR,
    option,
  }))

  const shapeOptions: ShapeOption[] = [
    {
      name: 'default',
      localizedName: t('shape.default'),
      value: RenderShape.ROUND,
    },
    {
      name: 'box',
      localizedName: t('shape.box'),
      value: RenderShape.BOX,
    },
    {
      name: 'card',
      localizedName: t('shape.CARD'),
      value: RenderShape.CARD,
    },
  ]

  const applyColor = (colorOption: ColorOption | null) => {
    for (const item of canvasStore.selectedItems) {
      if (isColorable(item)) item.setColorOption(colorOption?.option ?? null)
    }

    canvasRefresh.refreshCanvas()
  }

  const applyShape = (shapeOption: ShapeOption) => {
    const selectedNodes = Array.from(canvasStore.selectedItems).filter(
      (item): item is LGraphNode => item instanceof LGraphNode,
    )

    if (selectedNodes.length === 0) {
      return
    }

    selectedNodes.forEach((node) => {
      node.shape = shapeOption.value
    })

    canvasRefresh.refreshCanvas()
  }

  const getCurrentColor = (): ColorOption | null => {
    const selectedItems = Array.from(canvasStore.selectedItems)
    if (selectedItems.length === 0) return null

    const firstColorableItem = selectedItems.find((item) => isColorable(item))
    if (!firstColorableItem || !isColorable(firstColorableItem)) return null

    const name = nodeColorChoiceName(
      LGraphCanvas.node_colors,
      firstColorableItem.getColorOption(),
    )
    return colorOptions.find((option) => option.name === name) ?? null
  }

  const getCurrentShape = (): ShapeOption | null => {
    const selectedNodes = Array.from(canvasStore.selectedItems).filter(
      (item): item is LGraphNode => item instanceof LGraphNode,
    )

    if (selectedNodes.length === 0) return null

    const firstNode = selectedNodes[0]
    const currentShape = firstNode.shape ?? RenderShape.ROUND

    return (
      shapeOptions.find((option) => option.value === currentShape) ??
      shapeOptions[0]
    )
  }

  return {
    colorOptions,
    shapeOptions,
    applyColor,
    applyShape,
    getCurrentColor,
    getCurrentShape,
  }
}
