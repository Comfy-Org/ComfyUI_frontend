import type { LGraphNode } from '@/lib/litegraph/src/litegraph'

/** What kind of selection the example prompts are for. */
export type SelectionKind =
  | 'single'
  | 'error'
  | 'media'
  | 'prompt'
  | 'model'
  | 'output'
  | 'multiple'

/** One example prompt: its copy key under `agent.canvas.examples`, and whether it builds or edits rather than asks. */
export interface ExamplePrompt {
  key: string
  action: boolean
}

const ask = (key: string): ExamplePrompt => ({ key, action: false })
const act = (key: string): ExamplePrompt => ({ key, action: true })

/** Jo's example prompts from the PRD's Langfuse appendix, three per selection kind. */
export const EXAMPLE_PROMPTS: Record<SelectionKind, readonly ExamplePrompt[]> =
  {
    single: [
      ask('whatDoesNode'),
      ask('explainSettings'),
      ask('suggestSettings')
    ],
    error: [ask('whyFailing'), act('fixError'), ask('whatMissing')],
    media: [act('upscale'), act('editImage'), act('animate')],
    prompt: [ask('improvePrompt'), ask('moreCinematic'), ask('shorten')],
    model: [act('buildAround'), ask('whatCanIDo'), ask('rightModel')],
    output: [ask('describeResult'), ask('makeSharper'), ask('looksOff')],
    multiple: [ask('howConnect'), act('combine'), ask('explainGroup')]
  }

/** The parts of a node that decide its selection kind. */
export interface NodeTraits {
  type: string
  hasError: boolean
  isOutput: boolean
}

/** A node's traits, read from the graph. */
export function nodeTraits(node: LGraphNode): NodeTraits {
  const nodeClass = node.constructor as typeof LGraphNode
  return {
    type: node.type,
    hasError: !!node.has_errors,
    isOutput: !!nodeClass.nodeData?.output_node
  }
}

/** The selection kind for these nodes; an error wins over the node's own kind. */
export function selectionKind(nodes: readonly NodeTraits[]): SelectionKind {
  if (nodes.length !== 1) return nodes.length ? 'multiple' : 'single'
  const [node] = nodes
  if (node.hasError) return 'error'
  if (/^Load(Image|Video)/.test(node.type)) return 'media'
  if (/TextEncode|Prompt/.test(node.type)) return 'prompt'
  if (/Loader/.test(node.type)) return 'model'
  if (node.isOutput) return 'output'
  return 'single'
}
