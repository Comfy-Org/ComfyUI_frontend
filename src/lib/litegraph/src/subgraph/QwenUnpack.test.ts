import type {
  ComfyApiWorkflow,
  ComfyWorkflowJSON,
} from '@comfyorg/graph-model/workflowSchema'
import type { ComfyInputsSpec } from '@comfyorg/object-info-parser'
import { assert, expect, it } from 'vitest'

import type { LGraph } from '@/lib/litegraph/src/litegraph'
import { LiteGraph } from '@/lib/litegraph/src/litegraph'
import { useApp } from '@/scripts/appInstance'
import { graphToPrompt } from '@/utils/executionUtil'

import {
  createTestSubgraphData,
  createTestSubgraphNode,
} from './__fixtures__/subgraphHelpers'

async function addNode(
  graph: LGraph,
  name: string,
  input: ComfyInputsSpec,
  output: string[],
) {
  await useApp().registerNodeDef(name, {
    name,
    display_name: name,
    category: 'test',
    python_module: 'test',
    description: '',
    input,
    output,
    output_name: output,
    output_node: output.length === 0,
  })
  const node = LiteGraph.createNode(name)
  assert.exists(node)
  graph.add(node)
  return node
}

async function addSwitch(graph: LGraph) {
  const template = { allowed_types: '*', template_id: 'branch' }
  return addNode(
    graph,
    'TestSwitch',
    {
      required: { switch: ['BOOLEAN', { default: false }] },
      optional: {
        on_false: ['COMFY_MATCHTYPE_V3', { template }],
        on_true: ['COMFY_MATCHTYPE_V3', { template }],
      },
    },
    ['STRING'],
  )
}

async function createPackedGraph() {
  const graph = useApp().createRootGraph()
  const subgraph = graph.createSubgraph(createTestSubgraphData())
  const host = createTestSubgraphNode(subgraph)
  graph.add(host)
  const source = await addNode(graph, 'TestSource', {}, ['IMAGE', 'STRING'])
  const generator = await addNode(
    subgraph,
    'TestGenerate',
    {
      required: { prompt: ['STRING', { multiline: true }] },
      optional: {
        images: [
          'COMFY_AUTOGROW_V3',
          {
            template: {
              input: { required: { image: ['IMAGE', {}] } },
              names: ['image1', 'image2'],
              min: 0,
            },
          },
        ],
        thinking: ['BOOLEAN', { default: true }],
        use_default_template: ['BOOLEAN', { default: true }],
        system_prompt: ['STRING', { forceInput: true }],
      },
    },
    ['STRING'],
  )
  const branch = await addSwitch(subgraph)
  const sink = await addNode(
    graph,
    'TestSink',
    {
      required: { text: ['STRING', { forceInput: true }] },
    },
    [],
  )

  const image = subgraph.addInput('image', 'IMAGE')
  image.connect(generator.findInputSlot('images.image1', true), generator)
  const system = subgraph.addInput('system', 'STRING')
  system.connect(generator.findInputSlot('system_prompt', true), generator)
  const prompt = subgraph.addInput('prompt', 'STRING')
  prompt.connect(branch.findInputSlot('on_false', true), branch)
  prompt.connect(generator.findInputSlot('prompt', true), generator)
  const thinking = subgraph.addInput('thinking', 'BOOLEAN')
  thinking.connect(generator.findInputSlot('thinking', true), generator)
  generator.connect(0, branch, 'on_true')
  subgraph.addOutput('text', 'STRING').connect(branch.outputs[0], branch)
  source.connect(0, host, 'image')
  source.connect(1, host, 'system')
  host.connect(0, sink, 'text')

  const text = host.getWidgetFromSlot(host.findInputSlot('prompt', true))
  const toggle = host.getWidgetFromSlot(host.findInputSlot('thinking', true))
  assert.exists(text)
  assert.exists(toggle)
  text.value = 'test prompt'
  toggle.value = false
  return graph
}

function reload(graph: LGraph, workflow: ComfyWorkflowJSON) {
  const hasErrors = graph.configure(JSON.parse(JSON.stringify(workflow)))
  expect(hasErrors).toBe(false)
}

function expectInputs(output: ComfyApiWorkflow) {
  const nodes = Object.entries(output)
  const ids = Object.fromEntries(
    nodes.map(([id, node]) => [node.class_type, id]),
  )
  expect(nodes).toHaveLength(4)
  expect(
    Object.fromEntries(nodes.map(([, node]) => [node.class_type, node.inputs])),
  ).toStrictEqual({
    TestSource: {},
    TestGenerate: {
      prompt: 'test prompt',
      'images.image1': [ids.TestSource, 0],
      thinking: false,
      use_default_template: true,
      system_prompt: [ids.TestSource, 1],
    },
    TestSwitch: {
      switch: false,
      on_false: 'test prompt',
      on_true: [ids.TestGenerate, 0],
    },
    TestSink: { text: [ids.TestSwitch, 0] },
  })
}

it('keeps prompts, toggles and links on unpack and reload with autogrow images', async () => {
  const graph = await createPackedGraph()
  const packed = await graphToPrompt(graph)
  reload(graph, packed.workflow)
  const host = graph.nodes.find((node) => node.isSubgraphNode())
  assert.exists(host)
  expectInputs((await graphToPrompt(graph)).output)

  expect(graph.unpackSubgraph(host)).toBe(true)
  const { output, workflow } = await graphToPrompt(graph)
  expectInputs(output)

  reload(graph, workflow)
  expect((await graphToPrompt(graph)).output).toStrictEqual(output)
})

async function unpackOuterGraph(
  destination: 'sink' | 'switch' | 'prompt-only' = 'sink',
) {
  const graph = useApp().createRootGraph()
  const outer = graph.createSubgraph(createTestSubgraphData())
  const inner = graph.createSubgraph(createTestSubgraphData())
  const host = createTestSubgraphNode(outer)
  graph.add(host)
  const nested = createTestSubgraphNode(inner, { parentGraph: outer })
  outer.add(nested)
  if (destination === 'switch') {
    const branch = await addSwitch(inner)
    inner
      .addInput('message', '*')
      .connect(branch.findInputSlot('on_false', true), branch)
    await addNode(graph, 'TestSource', {}, ['IMAGE', 'STRING'])
  } else {
    const sink = await addNode(
      inner,
      'NestedSink',
      { required: { text: ['STRING', { forceInput: true }] } },
      [],
    )
    inner.addInput('message', 'STRING').connect(sink.inputs[0], sink)
  }
  const editor = await addNode(
    outer,
    'OuterEditor',
    { required: { text: ['STRING', {}] } },
    [],
  )
  if (destination === 'prompt-only') {
    const text = editor.getWidgetFromSlot(editor.inputs[0])
    assert.exists(text)
    text.serialize = false
  }
  const prompt = outer.addInput('prompt', 'STRING')
  prompt.connect(nested.inputs[0], nested)
  prompt.connect(editor.inputs[0], editor)
  const widget = host.getWidgetFromSlot(host.inputs[0])
  assert.exists(widget)
  widget.value = 'nested prompt'
  expect(graph.unpackSubgraph(host)).toBe(true)
  return graph
}

async function nestedText(graph: LGraph) {
  const { output } = await graphToPrompt(graph)
  return nestedTextFromOutput(output)
}

function nestedTextFromOutput(output: ComfyApiWorkflow) {
  const sink = Object.values(output).find(
    (node) => node.class_type === 'NestedSink',
  )
  assert.exists(sink)
  return sink.inputs.text
}

it('exports a retained prompt through a nested host without a widget', async () => {
  const graph = await unpackOuterGraph()
  expect(await nestedText(graph)).toBe('nested prompt')
})

it('keeps prompt-only values out of the workflow across nested unpacks', async () => {
  const graph = await unpackOuterGraph('prompt-only')
  expect(await nestedText(graph)).toBe('nested prompt')
  expect(JSON.stringify(graph.serialize())).not.toContain('nested prompt')
  const nested = graph.nodes.find((node) => node.isSubgraphNode())
  assert.exists(nested)
  expect(graph.unpackSubgraph(nested)).toBe(true)
  expect(await nestedText(graph)).toBe('nested prompt')
  const { workflow } = await graphToPrompt(graph)
  expect(JSON.stringify(workflow)).not.toContain('nested prompt')
  reload(graph, workflow)
  expect(await nestedText(graph)).toBeUndefined()
})

async function createPromptOnlyGraph() {
  const graph = useApp().createRootGraph()
  const outer = graph.createSubgraph(createTestSubgraphData())
  const inner = graph.createSubgraph(createTestSubgraphData())
  const host = createTestSubgraphNode(outer)
  graph.add(host)
  const nested = createTestSubgraphNode(inner, { parentGraph: outer })
  outer.add(nested)
  const sink = await addNode(
    inner,
    'NestedSink',
    { required: { text: ['STRING', { forceInput: true }] } },
    [],
  )
  const target = await addNode(
    inner,
    'TwoFields',
    { required: { text: ['STRING', {}], suffix: ['STRING', {}] } },
    [],
  )
  const suffix = target.getWidgetFromSlot(target.inputs[1])
  assert.exists(suffix)
  suffix.value = 'saved suffix'
  const editor = await addNode(
    inner,
    'TransientEditor',
    { required: { text: ['STRING', {}] } },
    [],
  )
  const text = editor.getWidgetFromSlot(editor.inputs[0])
  assert.exists(text)
  text.serialize = false
  const prompt = inner.addInput('message', 'STRING')
  prompt.connect(sink.inputs[0], sink)
  prompt.connect(target.inputs[0], target)
  prompt.connect(editor.inputs[0], editor)
  const widget = nested.getWidgetFromSlot(nested.inputs[0])
  assert.exists(widget)
  widget.value = 'temporary text'
  expect(outer.unpackSubgraph(nested)).toBe(true)
  return { graph, host }
}

function fieldInputs(output: ComfyApiWorkflow) {
  return Object.values(output).find((node) => node.class_type === 'TwoFields')
    ?.inputs
}

it('keeps later widget values in place when reloading a prompt-only fan-out', async () => {
  const { graph } = await createPromptOnlyGraph()
  const { workflow, output } = await graphToPrompt(graph)
  expect(fieldInputs(output)).toEqual({
    text: 'temporary text',
    suffix: 'saved suffix',
  })
  expect(JSON.stringify(workflow)).not.toContain('temporary text')
  reload(graph, workflow)
  const restored = await graphToPrompt(graph)
  expect(fieldInputs(restored.output)).toEqual({
    text: '',
    suffix: 'saved suffix',
  })
})

it('keeps prompt-only inputs live when unpacking the enclosing graph last', async () => {
  const { graph, host } = await createPromptOnlyGraph()
  expect(await nestedText(graph)).toBe('temporary text')
  expect(graph.unpackSubgraph(host)).toBe(true)
  expect(await nestedText(graph)).toBe('temporary text')
  const { workflow, output } = await graphToPrompt(graph)
  expect(fieldInputs(output)).toEqual({
    text: 'temporary text',
    suffix: 'saved suffix',
  })
  expect(JSON.stringify(workflow)).not.toContain('temporary text')
  reload(graph, workflow)
  expect(await nestedText(graph)).toBeUndefined()
})

function textWidget(graph: LGraph) {
  const target = graph.nodes.find((node) => node.type === 'TwoFields')
  assert.exists(target)
  const text = target.getWidgetFromSlot(target.inputs[0])
  assert.exists(text)
  return text
}

function editAndClearText(graph: LGraph) {
  const text = textWidget(graph)
  text.value = 'edited'
  text.value = ''
}

async function expectOnlyEditedFieldCleared(graph: LGraph) {
  const { output } = await graphToPrompt(graph)
  expect(fieldInputs(output)).toEqual({ text: '', suffix: 'saved suffix' })
  expect(nestedTextFromOutput(output)).toBe('temporary text')
}

it('respects a nested widget cleared before the first export', async () => {
  const { graph, host } = await createPromptOnlyGraph()
  editAndClearText(host.subgraph)
  await expectOnlyEditedFieldCleared(graph)
})

it('keeps a cleared field empty when unpacking the enclosing graph', async () => {
  const { graph, host } = await createPromptOnlyGraph()
  editAndClearText(host.subgraph)
  expect(graph.unpackSubgraph(host)).toBe(true)
  await expectOnlyEditedFieldCleared(graph)
})

it('respects a field cleared after unpacking the enclosing graph', async () => {
  const { graph, host } = await createPromptOnlyGraph()
  expect(graph.unpackSubgraph(host)).toBe(true)
  editAndClearText(graph)
  await expectOnlyEditedFieldCleared(graph)
})

it('lets a later widget edit replace the temporary prompt', async () => {
  const { graph, host } = await createPromptOnlyGraph()
  const text = textWidget(host.subgraph)
  text.value = 'edited'
  const { workflow, output } = await graphToPrompt(graph)
  expect(fieldInputs(output)?.text).toBe('edited')
  reload(graph, workflow)
  expect(fieldInputs((await graphToPrompt(graph)).output)?.text).toBe('edited')
})

it('keeps the prompt when the remaining nested host is unpacked', async () => {
  const graph = await unpackOuterGraph()
  reload(graph, (await graphToPrompt(graph)).workflow)
  const nested = graph.nodes.find((node) => node.isSubgraphNode())
  assert.exists(nested)
  expect(graph.unpackSubgraph(nested)).toBe(true)
  expect(await nestedText(graph)).toBe('nested prompt')
})

it('omits a retained string when a switch changes to images', async () => {
  const graph = await createPackedGraph()
  const host = graph.nodes.find((node) => node.isSubgraphNode())
  assert.exists(host)
  expect(graph.unpackSubgraph(host)).toBe(true)
  await expectSwitchPrompt(graph, 'test prompt')
})

it('preserves the prompt type across a nested wildcard input', async () => {
  const graph = await unpackOuterGraph('switch')
  reload(graph, (await graphToPrompt(graph)).workflow)
  const nested = graph.nodes.find((node) => node.isSubgraphNode())
  assert.exists(nested)
  expect(graph.unpackSubgraph(nested)).toBe(true)
  await expectSwitchPrompt(graph, 'nested prompt')
})

async function expectSwitchPrompt(graph: LGraph, prompt: string) {
  const branch = graph.nodes.find((node) => node.type === 'TestSwitch')
  const source = graph.nodes.find((node) => node.type === 'TestSource')
  assert.exists(branch)
  assert.exists(source)
  branch.disconnectInput(branch.findInputSlot('on_true'))
  assert.exists(source.connect(0, branch, 'on_true'))
  expect(branch.findInputSlot('on_false', true).type).toBe('IMAGE')
  const { output } = await graphToPrompt(graph)
  expect(output[String(branch.id)].inputs).not.toHaveProperty('on_false')
  branch.disconnectInput('on_true')
  assert.exists(source.connect(1, branch, 'on_true'))
  const restored = await graphToPrompt(graph)
  expect(restored.output[String(branch.id)].inputs.on_false).toBe(prompt)
}
