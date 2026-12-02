import { LGraphCanvas, LiteGraph } from '@/lib/litegraph/src/litegraph'

import { invalidArgument } from '@/platform/nodeApi/shared/invalidArgument'
import type { DefRegistry } from '@/platform/nodeApi/v4/types'

type TypeColors = Pick<
  DefRegistry,
  'typeColor' | 'nodeColor' | 'isTypeCompatible'
>

export function createTypeColors(): TypeColors {
  return {
    typeColor(type) {
      checkedText('typeColor', 'a type name', type)
      return shownColor(type) || undefined
    },

    nodeColor(name) {
      checkedText('nodeColor', 'a color name', name)
      if (!Object.hasOwn(LGraphCanvas.node_colors, name)) return undefined
      const { color, bgcolor, groupcolor } = LGraphCanvas.node_colors[name]
      return Object.freeze({ color, bgColor: bgcolor, groupColor: groupcolor })
    },

    isTypeCompatible(outputType, inputType) {
      checkedText('isTypeCompatible', 'an output type', outputType)
      checkedText('isTypeCompatible', 'an input type', inputType)
      return LiteGraph.isValidConnection(outputType, inputType)
    }
  }
}

function shownColor(type: string): string | undefined {
  const linkColors = LGraphCanvas.link_type_colors
  return Object.hasOwn(linkColors, type) ? linkColors[type] : undefined
}

function checkedText(member: string, needed: string, value: unknown): string {
  if (typeof value !== 'string' || value === '') {
    throw invalidArgument(member, needed, value)
  }
  return value
}
