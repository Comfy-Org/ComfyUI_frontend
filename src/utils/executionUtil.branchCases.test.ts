import { fromAny } from '@total-typescript/shoehorn'
import { describe, expect, it } from 'vitest'

import type { ComfyApiWorkflow } from '@comfyorg/graph-model/workflowSchema'

import casesJson from './__fixtures__/branchPruneCases.json'
import { findUnpickedBranchNodes } from './executionUtil'

interface BranchPruneCase {
  name: string
  prompt: ComfyApiWorkflow
  outputs: string[]
  keeps: string[]
}

const cases = fromAny<BranchPruneCase[], unknown>(casesJson)

describe('findUnpickedBranchNodes', () => {
  it.for(cases)('$name', ({ prompt, outputs, keeps }) => {
    const dropped = findUnpickedBranchNodes(prompt, new Set(outputs))

    const expected = Object.keys(prompt).filter((id) => !keeps.includes(id))
    expect([...dropped]).toEqual(expect.arrayContaining(expected))
    expect(dropped.size).toBe(expected.length)
  })

  it('prunes nothing when branch_names is missing', () => {
    const prompt = structuredClone(
      cases.find(({ name }) => name === 'first option picked')!.prompt
    )
    delete prompt['3'].inputs.branch_names

    expect(findUnpickedBranchNodes(prompt, new Set(['4'])).size).toBe(0)
  })

  it('picks by position in branch_names, as core does, when an input is unconnected', () => {
    const prompt: ComfyApiWorkflow = {
      '1': { class_type: 'LoaderB', inputs: {} },
      '2': { class_type: 'LoaderC', inputs: {} },
      '3': {
        class_type: 'BranchNode',
        inputs: {
          branch: 'C',
          branch_names: { __value__: ['B', 'C'] },
          'autogrow.branch1': ['1', 0],
          'autogrow.branch2': ['2', 0]
        }
      },
      '4': { class_type: 'Save', inputs: { images: ['3', 0] } }
    }

    expect(findUnpickedBranchNodes(prompt, new Set(['4']))).toEqual(
      new Set(['2'])
    )
  })

  it.for(['StartLoop', 'EndLoop'])('prunes nothing with only a %s', (loop) => {
    const prompt = structuredClone(
      cases.find(({ name }) => name === 'first option picked')!.prompt
    )
    prompt['9'] = { class_type: loop, inputs: {} }

    expect(findUnpickedBranchNodes(prompt, new Set(['4'])).size).toBe(0)
  })
})
