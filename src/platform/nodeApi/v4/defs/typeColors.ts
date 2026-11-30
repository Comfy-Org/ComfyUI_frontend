import { isStoreKey } from '@/platform/nodeApi/v4/checkedFields'
import { once } from 'es-toolkit'

import { LGraphCanvas, LiteGraph } from '@/lib/litegraph/src/litegraph'

import { invalidArgument } from '@/platform/nodeApi/shared/invalidArgument'
import type { DefRegistry, Unsubscribe } from '@/platform/nodeApi/v4/types'

type TypeColorMembers = Pick<
  DefRegistry,
  'typeColor' | 'setTypeColor' | 'nodeColor' | 'isTypeCompatible'
>

interface TypeColors extends TypeColorMembers {
  reapply(): void
}

interface Claim {
  readonly color: string
  readonly hostColor: string | undefined
}

export function createTypeColors(): TypeColors {
  const claimed = new Map<string, Claim>()

  function release(type: string, claim: Claim): void {
    claimed.delete(type)
    const linkColors = LGraphCanvas.link_type_colors
    if (linkColors[type] !== claim.color) return
    if (claim.hostColor !== undefined) linkColors[type] = claim.hostColor
    else delete linkColors[type]
  }

  return {
    typeColor(type) {
      checkedText('typeColor', 'a type name', type)
      return shownColor(type) || undefined
    },

    setTypeColor(type, color): Unsubscribe {
      checkedText('setTypeColor', 'a type name', type)
      if (!isStoreKey(type)) {
        throw invalidArgument('setTypeColor', 'a type name', type)
      }
      checkedText('setTypeColor', 'a color', color)
      if (claimed.has(type)) {
        throw invalidArgument('setTypeColor', 'a type no pack colors', type)
      }
      const hostColor = shownColor(type)
      if (hostColor) {
        throw invalidArgument(
          'setTypeColor',
          'a type the palette leaves uncolored',
          type
        )
      }
      const claim: Claim = { color, hostColor }
      claimed.set(type, claim)
      LGraphCanvas.link_type_colors[type] = color
      return once(() => release(type, claim))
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
    },

    reapply() {
      for (const [type, { color }] of claimed) {
        if (!shownColor(type)) LGraphCanvas.link_type_colors[type] = color
      }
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
