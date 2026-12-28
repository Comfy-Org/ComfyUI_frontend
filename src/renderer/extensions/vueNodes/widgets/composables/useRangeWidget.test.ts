import {
  deriveWidgetVisibility,
  isWidgetVisibleOnSurface,
} from '@comfyorg/graph-model/widgetVisibility'
import { LGraphNode } from '@comfyorg/litegraph/litegraph'
import { describe, expect, it } from 'vitest'

import { useRangeWidget } from './useRangeWidget'

describe(useRangeWidget, () => {
  it.for([
    { surface: 'vueNode', visible: true },
    { surface: 'panel', visible: false },
  ] as const)(
    'creates a range widget visible on $surface: $visible',
    ({ surface, visible }) => {
      const widget = useRangeWidget()(new LGraphNode('Levels'), {
        type: 'RANGE',
        name: 'levels',
      })

      expect(
        isWidgetVisibleOnSurface(deriveWidgetVisibility(widget), surface, {
          showAdvanced: true,
        }),
      ).toBe(visible)
    },
  )
})
