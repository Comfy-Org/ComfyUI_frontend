import { describe, expect, it } from 'vitest'

import { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { BoundingBoxWidget } from '@/lib/litegraph/src/widgets/BoundingBoxWidget'
import { NumberWidget } from '@/lib/litegraph/src/widgets/NumberWidget'

import { useBoundingBoxWidget } from './useBoundingBoxWidget'

function setup() {
  const node = new LGraphNode('test')
  const widget = useBoundingBoxWidget()(node, {
    type: 'BOUNDING_BOX',
    name: 'bbox',
  })
  if (!(widget instanceof BoundingBoxWidget))
    throw new Error('expected a BoundingBoxWidget')
  const sub = (name: string) => {
    const field = node.widgets?.find((w) => w.name === name)
    if (!(field instanceof NumberWidget))
      throw new Error(`expected a NumberWidget for ${name}`)
    return field
  }
  return { node, widget, sub }
}

describe('useBoundingBoxWidget', () => {
  it('writes a field edit into the box value', () => {
    const { node, widget, sub } = setup()
    sub('x').setValue(40, { node })
    expect(widget.value).toEqual({ x: 40, y: 0, width: 512, height: 512 })
  })

  it('parses a box value written as JSON text into an object', () => {
    const { node, widget, sub } = setup()
    widget.setValue('{"x":920,"y":0,"width":580,"height":580}' as never, {
      node,
    })
    expect(widget.value).toEqual({ x: 920, y: 0, width: 580, height: 580 })
    expect(sub('x').value).toBe(920)
    expect(sub('width').value).toBe(580)
  })

  it('accepts a field edit while the box value is JSON text', () => {
    const { node, widget, sub } = setup()
    widget.value = '{"x":920,"y":0,"width":580,"height":580}' as never
    expect(() => sub('x').setValue(100, { node })).not.toThrow()
    expect(widget.value).toEqual({ x: 100, y: 0, width: 580, height: 580 })
  })

  it('falls back to the field values when the box value is unreadable', () => {
    const { node, widget, sub } = setup()
    widget.value = 'not a box' as never
    expect(() => sub('y').setValue(8, { node })).not.toThrow()
    expect(widget.value).toEqual({ x: 0, y: 8, width: 512, height: 512 })
  })
})
