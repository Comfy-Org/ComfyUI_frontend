import { describe, expect, it } from 'vitest'

import { LGraphNode } from '@/lib/litegraph/src/litegraph'
import type { IBaseWidget, INumericWidget } from '@comfyorg/graph-model/widgets'

import { useBoundingBoxWidget } from './useBoundingBoxWidget'

function setup() {
  const node = new LGraphNode('test')
  const widget = useBoundingBoxWidget()(node, {
    type: 'BOUNDING_BOX',
    name: 'bbox'
  })
  const sub = (name: string) =>
    node.widgets!.find((w) => w.name === name) as INumericWidget &
      IBaseWidget & {
        setValue(value: unknown, options: { node: LGraphNode }): void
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
    const parent = widget as typeof widget & {
      setValue(value: unknown, options: { node: LGraphNode }): void
    }
    parent.setValue('{"x":920,"y":0,"width":580,"height":580}', { node })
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
