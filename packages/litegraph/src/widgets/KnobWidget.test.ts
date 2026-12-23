import { describe, expect, it } from 'vitest'

import {
  createMockCanvas,
  createMockCanvasPointerEvent,
} from '#/__fixtures__/canvasTestUtils'
import { LGraphNode } from '#/litegraph'
import { KnobWidget } from '#/widgets/KnobWidget'

describe('KnobWidget', () => {
  it.for([
    { movementX: 1, expected: 0.123456 },
    { movementX: 16, expected: 0.2 },
  ])(
    'stores $expected after a $movementX px drag',
    ({ movementX, expected }) => {
      const node = new LGraphNode('TestNode')
      const widget = new KnobWidget(
        {
          type: 'knob',
          name: 'test',
          value: 0.123456,
          options: { min: 0, max: 1, step2: 0.1, precision: 1 },
          y: 0,
        },
        node,
      )
      node.addCustomWidget(widget)

      widget.onDrag({
        e: createMockCanvasPointerEvent(0, 0, { movementX, movementY: 0 }),
        node,
        canvas: createMockCanvas(),
      })

      expect(widget.value).toBe(expected)
    },
  )
})
