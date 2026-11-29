import { useI18n } from 'vue-i18n'

import type { ColorOption as CanvasColorOption } from '@/lib/litegraph/src/litegraph'
import {
  LGraphCanvas,
  LGraphNode,
  LiteGraph,
  RenderShape,
  isColorable
} from '@/lib/litegraph/src/litegraph'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'

import { useCanvasRefresh } from './useCanvasRefresh'

interface ColorOption {
  name: string
  localizedName: string
  value: string
}

interface NodeColorOption {
  name: string
  bgcolor: string
}

export const NO_COLOR_OPTION_NAME = 'noColor'

/** Node color choices: no color first, then each `LGraphCanvas.node_colors` entry. */
export function getNodeColorOptions(): NodeColorOption[] {
  return [
    { name: NO_COLOR_OPTION_NAME, bgcolor: LiteGraph.NODE_DEFAULT_BGCOLOR },
    ...Object.entries(LGraphCanvas.node_colors).map(([name, color]) => ({
      name,
      bgcolor: color.bgcolor
    }))
  ]
}

/** Sets the named node color on every colorable item and returns the applied canvas option. */
export function applyColorOption(
  items: Iterable<unknown>,
  colorName: string
): CanvasColorOption | null {
  const canvasColorOption =
    colorName === NO_COLOR_OPTION_NAME
      ? null
      : LGraphCanvas.node_colors[colorName]
  for (const item of items) {
    if (isColorable(item)) item.setColorOption(canvasColorOption)
  }
  return canvasColorOption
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

  const colorOptions: ColorOption[] = getNodeColorOptions().map(
    ({ name, bgcolor }) => ({
      name,
      localizedName: t(`color.${name}`),
      value: bgcolor
    })
  )
  const noColorOption = colorOptions[0]

  const shapeOptions: ShapeOption[] = [
    {
      name: 'default',
      localizedName: t('shape.default'),
      value: RenderShape.ROUND
    },
    {
      name: 'box',
      localizedName: t('shape.box'),
      value: RenderShape.BOX
    },
    {
      name: 'card',
      localizedName: t('shape.CARD'),
      value: RenderShape.CARD
    }
  ]

  const applyColor = (colorOption: ColorOption | null) => {
    applyColorOption(
      canvasStore.selectedItems,
      colorOption?.name ?? NO_COLOR_OPTION_NAME
    )
    canvasRefresh.refreshCanvas()
  }

  const applyShape = (shapeOption: ShapeOption) => {
    const selectedNodes = Array.from(canvasStore.selectedItems).filter(
      (item): item is LGraphNode => item instanceof LGraphNode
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

    const currentColorOption = firstColorableItem.getColorOption()
    const currentBgColor = currentColorOption?.bgcolor ?? null

    return (
      colorOptions.find((option) => option.value === currentBgColor) ??
      noColorOption
    )
  }

  const getCurrentShape = (): ShapeOption | null => {
    const selectedNodes = Array.from(canvasStore.selectedItems).filter(
      (item): item is LGraphNode => item instanceof LGraphNode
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
    getCurrentShape
  }
}
