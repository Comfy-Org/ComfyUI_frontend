import type { ISerialisedNode } from '@comfyorg/graph-model/serialisation'
import { LGraph, LGraphNode } from '@comfyorg/litegraph/litegraph'
import type { ComfyNodeDef as ComfyNodeDefV1 } from '@comfyorg/object-info-parser'
import { setAssertReporter } from '@comfyorg/shared-frontend-utils/assert'
import { reportError } from '@comfyorg/telemetry/reportError'
import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'

import { useNodeDefStore } from '@/stores/nodeDefStore'

import {
  classifyWidgetValuesForm,
  provenWidgetValuesForm,
  replicatedWidgetValues,
  resetWidgetFormSuppressionTally,
  valueWidgetsOnly,
  widgetFormSuppressionTally,
  widgetValuesFormVerdict,
} from './widgetValuesForm'

function nodeDef(
  name: string,
  required: NonNullable<ComfyNodeDefV1['input']>['required'],
): ComfyNodeDefV1 {
  return {
    name,
    display_name: name,
    category: 'test',
    python_module: 'custom_nodes.test',
    description: '',
    input: { required },
    output: [],
    output_name: [],
    output_is_list: [],
    output_node: false,
  }
}

function nodeWith(type: string, build: (node: LGraphNode) => void): LGraphNode {
  const node = detachedNodeWith(type, build)
  new LGraph().add(node)
  return node
}

/**
 * Graph registration collapses two widgets that share a name, so a node that
 * carries the duplicate has to be built outside a graph.
 */
function detachedNodeWith(
  type: string,
  build: (node: LGraphNode) => void,
): LGraphNode {
  const node = new LGraphNode(type, type)
  node.serialize_widgets = true
  build(node)
  return node
}

/** The post-hook serialization, as `wireNodeSnapshot` reads it. */
function serializedOf(node: LGraphNode): ISerialisedNode {
  return node.serialize()
}

function recordNoValueClasses(count: number): void {
  Array.from({ length: count }, (_, index) =>
    nodeWith(`OnlyButton${index}`, (node) => {
      node.addWidget('button', 'refresh', 'refresh', () => {})
    }),
  ).forEach((node) => {
    provenWidgetValuesForm(node, {}, serializedOf(node))
  })
}

beforeEach(() => {
  resetWidgetFormSuppressionTally()
  useNodeDefStore().updateNodeDefs([])
})

describe('the proven widget form', () => {
  it('declares the live order for a node nothing interfered with', () => {
    const node = nodeWith('Plain', (n) => {
      n.addWidget('number', 'steps', 20, () => {})
      n.addWidget('text', 'prompt', 'hello', () => {})
    })

    expect(widgetValuesFormVerdict(node)).toEqual({
      declared: true,
      form: { order: ['steps', 'prompt'] },
    })
    expect(widgetFormSuppressionTally()).toEqual([])
  })

  it('declares the live form for a value-dependent layout', () => {
    useNodeDefStore().addNodeDef(
      nodeDef('Dynamic', { mode: ['COMFY_DYNAMICCOMBO_V3', {}] }),
    )
    const node = nodeWith('Dynamic', (n) => {
      n.addWidget('combo', 'mode', 'a', () => {}, { values: ['a'] })
      n.addWidget('number', 'mode.steps', 4, () => {})
    })

    expect(widgetValuesFormVerdict(node)).toEqual({
      declared: true,
      form: { order: ['mode', 'mode.steps'] },
    })
  })

  it('suppresses a dynamic combo whose nested layout is value-dependent', () => {
    useNodeDefStore().addNodeDef(
      nodeDef('NestedAutogrow', {
        mode: [
          'COMFY_DYNAMICCOMBO_V3',
          {
            options: [
              {
                key: 'advanced',
                inputs: {
                  required: {
                    rows: ['COMFY_AUTOGROW_V3', {}],
                  },
                },
              },
            ],
          },
        ],
      }),
    )
    const node = nodeWith('NestedAutogrow', (n) => {
      n.addWidget('combo', 'mode', 'advanced', () => {}, {
        values: ['advanced'],
      })
    })

    expect(widgetValuesFormVerdict(node)).toMatchObject({
      declared: false,
      reason: 'value_dependent_layout',
    })
  })

  it('declares nothing for a missing-node shell that round-trips a stored payload', () => {
    const node = nodeWith('Uninstalled', (n) => {
      n.addWidget('text', 'UNKNOWN', 'fabricated', () => {})
    })
    node.last_serialization = fromPartial<ISerialisedNode>({
      id: 1,
      type: 'Uninstalled',
      widgets_values: ['real value'],
      widgets_values_named: { real_name: 'real value' },
    })

    expect(widgetValuesFormVerdict(node)).toMatchObject({
      declared: false,
      reason: 'shell_last_serialization',
    })
  })
})

describe('invariant 3 — the wire values still fit the live widgets', () => {
  it('ignores a hook value the Agent wire filters out', () => {
    const node = nodeWith('VHS_Probe', (n) => {
      n.addWidget('text', 'filename', 'clip', () => {})
      const hidden = n.addWidget('text', 'vhslatentpreview', 'x', () => {})
      hidden.serialize = false
      hidden.options.serialize = false
      n.onSerialize = (data: ISerialisedNode) => {
        data.widgets_values_named = {
          ...data.widgets_values_named,
          vhslatentpreview: 'x',
        }
      }
    })

    expect(widgetValuesFormVerdict(node)).toEqual({
      declared: true,
      form: { order: ['filename'] },
    })
  })

  it('uses the post-hook widget list when the hook drops a widget', () => {
    const node = nodeWith('Shrinking', (n) => {
      n.addWidget('text', 'prompt', 'a', () => {})
      n.addWidget('text', 'extra', 'b', () => {})
      n.onSerialize = () => {
        n.widgets?.pop()
      }
    })

    expect(widgetValuesFormVerdict(node)).toEqual({
      declared: true,
      form: { order: ['prompt'] },
    })
  })

  it('still declares a form when the hook only reorders the named keys', () => {
    // Key order inside `widgets_values_named` is not meaningful — an
    // integer-like name is enumeration-reordered by the object itself, which
    // is the reason the form exists. Comparing sequences here would refuse a
    // pack that broke nothing.
    const node = nodeWith('Reordering', (n) => {
      n.addWidget('text', '2', 'two', () => {})
      n.addWidget('text', '1', 'one', () => {})
      n.onSerialize = (data: ISerialisedNode) => {
        data.widgets_values_named = { '1': 'one', '2': 'two' }
      }
    })

    expect(widgetValuesFormVerdict(node)).toEqual({
      declared: true,
      form: { order: ['2', '1'] },
    })
  })
})

describe('the last writer of the payload', () => {
  class RewritesAfterCore extends LGraphNode {
    override serializeFromStoreState(
      ...args: Parameters<LGraphNode['serializeFromStoreState']>
    ): ISerialisedNode {
      const serialized = super.serializeFromStoreState(...args)
      serialized.widgets_values_named = { prompt: 'a' }
      return serialized
    }
  }

  it('refuses a class that rewrites the named keys after core wrote them', () => {
    const node = new RewritesAfterCore('LastWriter', 'LastWriter')
    node.serialize_widgets = true
    node.addWidget('text', 'prompt', 'a', () => {})
    node.addWidget('text', 'extra', 'b', () => {})
    new LGraph().add(node)

    expect(widgetValuesFormVerdict(node)).toMatchObject({
      declared: false,
      reason: 'hook_changed_serialized_widgets',
    })
  })
})

describe('positional compatibility data', () => {
  it('ignores positional values because the Agent wire sends named values', () => {
    const node = nodeWith('Rewriting', (n) => {
      n.addWidget('text', 'prompt', 'a', () => {})
      n.addWidget('text', 'extra', 'b', () => {})
      n.onSerialize = (data: ISerialisedNode) => {
        data.widgets_values = ['only one']
      }
    })

    expect(widgetValuesFormVerdict(node)).toEqual({
      declared: true,
      form: { order: ['prompt', 'extra'] },
    })
  })

  it('counts button widgets, which core serialises and the wire drops', () => {
    const node = nodeWith('Buttoned', (n) => {
      n.addWidget('text', 'prompt', 'a', () => {})
      n.addWidget('button', 'refresh', 'refresh', () => {})
    })

    expect(widgetValuesFormVerdict(node)).toEqual({
      declared: true,
      form: { order: ['prompt'] },
    })
  })
})

describe('the Agent wire value filter', () => {
  it('preserves an own __proto__ value', () => {
    const node = nodeWith('PrototypeNamed', (n) => {
      n.addWidget('text', '__proto__', 'safe', () => {})
    })
    const named = Object.create(null) as Record<string, unknown>
    Object.defineProperty(named, '__proto__', {
      value: 'safe',
      enumerable: true,
    })

    const values = valueWidgetsOnly(node, named)

    expect(Object.hasOwn(values, '__proto__')).toBe(true)
    expect(values.__proto__).toBe('safe')
  })

  it('keeps a value widget when a same-named button appears first', () => {
    const node = detachedNodeWith('ButtonTwin', (n) => {
      n.addWidget('button', 'shared', 'refresh', () => {})
      n.addWidget('text', 'shared', 'value', () => {})
    })

    expect(valueWidgetsOnly(node, { shared: 'value' })).toEqual({
      shared: 'value',
    })
  })
})

describe('guards on the value filter', () => {
  it('refuses an order entry naming a widget core would not serialise', () => {
    const node = nodeWith('Hiding', (n) => {
      n.addWidget('text', 'prompt', 'a', () => {})
      const hidden = n.addWidget('text', 'hidden', 'b', () => {})
      hidden.serialize = false
      hidden.options.serialize = false
    })

    expect(
      classifyWidgetValuesForm(
        node,
        { prompt: 'a', hidden: 'b' },
        serializedOf(node),
      ),
    ).toMatchObject({
      declared: false,
      reason: 'declared_keys_disagree',
      detail: { undeclared: ['hidden'] },
    })
  })

  it('refuses an order entry whose value will not travel on the wire', () => {
    // `values` goes out as JSON, so only enumerable own keys arrive. An order
    // entry backed by a key `Object.hasOwn` can see and `Object.keys` cannot
    // would order a value the host never receives.
    const node = nodeWith('Residual', (n) => {
      n.addWidget('text', 'prompt', 'a', () => {})
      n.addWidget('text', 'residue', 'b', () => {})
    })
    const values: Record<string, unknown> = { prompt: 'a' }
    Object.defineProperty(values, 'residue', {
      value: 'b',
      enumerable: false,
    })

    expect(
      classifyWidgetValuesForm(node, values, serializedOf(node)),
    ).toMatchObject({
      declared: false,
      reason: 'declared_keys_disagree',
      detail: { unvalued: ['residue'] },
    })
  })

  it('adds a prompt-only value to the semantic widget snapshot', () => {
    const node = nodeWith('PromptOnly', (n) => {
      const prompt = n.addWidget('number', 'prompt', 7, () => {})
      prompt.serialize = false
      prompt.options.serialize = true
      n.addWidget('number', 'saved', 11, () => {})
    })
    const serialized = serializedOf(node)

    expect(
      replicatedWidgetValues(node, serialized.widgets_values_named!),
    ).toEqual({ prompt: 7, saved: 11 })
  })
})

describe('the legitimate shapes a producer cannot describe', () => {
  it('reports a value whose widget is gone but whose store entry is not', () => {
    const node = nodeWith('Vanishing', (n) => {
      n.addWidget('text', 'prompt', 'a', () => {})
    })

    expect(
      classifyWidgetValuesForm(
        node,
        { prompt: 'a', vanished: 'b' },
        serializedOf(node),
      ),
    ).toMatchObject({
      declared: false,
      reason: 'value_has_no_live_widget',
      detail: { names: ['vanished'] },
    })
  })

  it('reports an unnamed value widget', () => {
    const node = nodeWith('Unnamed', (n) => {
      n.addWidget('text', 'prompt', 'a', () => {})
      n.addWidget('text', '', 'b', () => {})
    })

    expect(widgetValuesFormVerdict(node)).toMatchObject({
      declared: false,
      reason: 'unnamed_value_widget',
    })
  })

  it('reports two value widgets sharing a name', () => {
    const node = detachedNodeWith('Duplicated', (n) => {
      n.addWidget('text', 'prompt', 'a', () => {})
      n.addWidget('text', 'prompt', 'b', () => {})
    })

    expect(widgetValuesFormVerdict(node)).toMatchObject({
      declared: false,
      reason: 'duplicate_widget_name',
    })
  })

  it('has nothing to declare for a node whose only widget is a button', () => {
    const node = nodeWith('OnlyButton', (n) => {
      n.addWidget('button', 'refresh', 'refresh', () => {})
    })

    expect(widgetValuesFormVerdict(node)).toMatchObject({
      declared: false,
      reason: 'no_value_widgets',
    })
  })
})

describe('the invariant channel', () => {
  it('routes a broken invariant through assert without stopping the mint', () => {
    const node = nodeWith('Rewriting', (n) => {
      n.addWidget('text', 'prompt', 'a', () => {})
      n.addWidget('text', 'extra', 'b', () => {})
      n.onSerialize = (data: ISerialisedNode) => {
        data.widgets_values_named = { prompt: 'a' }
      }
    })
    const serialized = serializedOf(node)
    const values = valueWidgetsOnly(node, serialized.widgets_values_named!)

    expect(provenWidgetValuesForm(node, values, serialized)).toBeUndefined()
    expect(console.error).toHaveBeenCalledWith(
      expect.stringContaining('Agent widget form invariant 3'),
    )
  })

  it('names the invariant and the ADR, and keeps values out of the message', () => {
    vi.stubEnv('DEV', false)
    const reporter = vi.fn()
    setAssertReporter(reporter)
    onTestFinished(() => setAssertReporter(null))
    const node = nodeWith('Shrinking', (n) => {
      n.addWidget('text', 'prompt', 'a', () => {})
      n.addWidget('text', 'extra', 'b', () => {})
      n.onSerialize = (data: ISerialisedNode) => {
        data.widgets_values_named = { prompt: 'a' }
      }
    })
    const serialized = serializedOf(node)
    const values = valueWidgetsOnly(node, serialized.widgets_values_named!)

    provenWidgetValuesForm(node, values, serialized)

    expect(reporter).toHaveBeenCalledWith(
      expect.stringContaining('Agent widget form invariant 3'),
      expect.objectContaining({ nodeType: 'Shrinking' }),
    )
    const [message] = reporter.mock.calls[0] as [string]
    expect(message).toContain(
      'docs/adr/WIDGET-SERIALIZATION-agent-wire-widget-form-is-proven-not-derived.md',
    )
    expect(message).not.toContain('Shrinking')
  })
})

describe('invariant 4 — the undeclared-form production signal', () => {
  it('reports the class and the reason, once per pair', () => {
    const build = (n: LGraphNode) => {
      n.addWidget('text', 'prompt', 'a', () => {})
      n.addWidget('text', 'prompt', 'b', () => {})
    }
    const values = { prompt: 'b' }
    const first = detachedNodeWith('Duplicated', build)
    const repeat = detachedNodeWith('Duplicated', build)

    provenWidgetValuesForm(first, values, serializedOf(first))
    provenWidgetValuesForm(repeat, values, serializedOf(repeat))

    expect(reportError).toHaveBeenCalledTimes(1)
    expect(reportError).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining(
          'object-shaped widget values with no declared form',
        ),
      }),
      expect.objectContaining({
        errorType: 'agent_widget_form_undeclared',
        surface: 'agent',
        level: 'warning',
        tags: { node_type: 'Duplicated', reason: 'duplicate_widget_name' },
        fingerprint: [
          'agent_widget_form_undeclared',
          'duplicate_widget_name',
          'Duplicated',
        ],
      }),
    )
  })

  it('does not report a node that has nothing to declare', () => {
    const node = nodeWith('OnlyButton', (n) => {
      n.addWidget('button', 'refresh', 'refresh', () => {})
    })

    expect(provenWidgetValuesForm(node, {}, serializedOf(node))).toBeUndefined()
    expect(reportError).not.toHaveBeenCalled()
  })

  it('does not spend the report budget on classes with nothing to declare', () => {
    recordNoValueClasses(100)
    const node = detachedNodeWith('DuplicatedAfterButtons', (n) => {
      n.addWidget('text', 'prompt', 'a', () => {})
      n.addWidget('text', 'prompt', 'b', () => {})
    })

    provenWidgetValuesForm(node, { prompt: 'b' }, serializedOf(node))

    expect(reportError).toHaveBeenCalledTimes(1)
    expect(reportError).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({
        tags: {
          node_type: 'DuplicatedAfterButtons',
          reason: 'duplicate_widget_name',
        },
      }),
    )
  })

  it('keeps a per-class tally a bulk pass can read without telemetry', () => {
    const duplicated = detachedNodeWith('Duplicated', (n) => {
      n.addWidget('text', 'prompt', 'a', () => {})
      n.addWidget('text', 'prompt', 'b', () => {})
    })

    provenWidgetValuesForm(
      duplicated,
      { prompt: 'b' },
      serializedOf(duplicated),
    )

    expect(widgetFormSuppressionTally()).toEqual([
      { nodeType: 'Duplicated', reason: 'duplicate_widget_name', count: 1 },
    ])
  })

  it('classifies a dynamic layout for a bulk pass without reporting', () => {
    useNodeDefStore().addNodeDef(
      nodeDef('Dynamic', { mode: ['COMFY_DYNAMICCOMBO_V3', {}] }),
    )
    const node = nodeWith('Dynamic', (n) => {
      n.addWidget('combo', 'mode', 'a', () => {}, { values: ['a'] })
    })

    expect(widgetValuesFormVerdict(node)).toEqual({
      declared: true,
      form: { order: ['mode'] },
    })
    expect(reportError).not.toHaveBeenCalled()
    expect(widgetFormSuppressionTally()).toEqual([])
  })
})
