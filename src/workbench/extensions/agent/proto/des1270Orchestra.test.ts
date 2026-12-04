import { beforeEach, describe, expect, it, vi } from 'vitest'

import { RESULT_MS, chats, resetChats } from './des1270'
import type { PlanNode } from './des1270Orchestra'
import {
  actorOnCanvas,
  answerActor,
  askActor,
  failActor,
  finishActor,
  holdLead,
  orchestrate,
  planSubtasks,
  retryActor,
  stopActor,
  subtasksOf
} from './des1270Orchestra'

const TAB = 'doc:aaaa'

const DEFAULT_GRAPH: PlanNode[] = [
  { id: '4', title: 'Load Checkpoint', type: 'CheckpointLoaderSimple' },
  { id: '6', title: 'CLIP Text Encode (Prompt)', type: 'CLIPTextEncode' },
  { id: '7', title: 'CLIP Text Encode (Prompt)', type: 'CLIPTextEncode' },
  { id: '5', title: 'Empty Latent Image', type: 'EmptyLatentImage' },
  { id: '3', title: 'KSampler', type: 'KSampler' },
  { id: '8', title: 'VAE Decode', type: 'VAEDecode' },
  { id: '9', title: 'Save Image', type: 'SaveImage' }
]

const byId = (id: string) => chats.value.find((chat) => chat.id === id)

function startLead() {
  const lead = orchestrate(TAB, 'Make this sharper', DEFAULT_GRAPH)
  if (!lead) throw new Error('expected a lead')
  const [sampler, upscaler, prompt] = (lead.subtaskIds ?? []).map((id) =>
    byId(id)!
  )
  return { lead, sampler, upscaler, prompt }
}

describe('DES-1270 orchestrated lead and subagents', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    resetChats()
  })

  it.for([
    {
      name: 'a default graph splits into sampler, output and prompt groups',
      nodes: DEFAULT_GRAPH,
      plan: [
        ['sampler', ['3']],
        ['upscaler', ['8', '9']],
        ['prompt', ['6', '7']]
      ]
    },
    {
      name: 'an unknown graph splits into up to three chunks',
      nodes: ['a', 'b', 'c', 'd'].map((id) => ({ id, title: id, type: 'X' })),
      plan: [
        ['settings', ['a', 'b']],
        ['settings', ['c', 'd']]
      ]
    },
    { name: 'an empty graph has nothing to plan', nodes: [], plan: [] }
  ])('$name', ({ nodes, plan }) => {
    expect(
      planSubtasks(nodes).map(({ kind, nodes }) => [
        kind,
        nodes.map((n) => n.id)
      ])
    ).toEqual(plan)
  })

  it('logs a Started line per subagent in the lead thread and sets them all working', () => {
    const { lead } = startLead()

    expect(lead.messages.map((m) => m.text)).toEqual([
      'Make this sharper',
      'Started · Ada: Raise sampler steps',
      'Started · Milo: Swap upscaler',
      'Started · Juno: Tighten prompt'
    ])
    expect(lead.status).toBe('working')
    expect(subtasksOf(lead.id).every(actorOnCanvas)).toBe(true)
  })

  it('runs the subagents in parallel: the upscaler asks, the others finish with a fresh result', () => {
    const { lead, sampler, upscaler } = startLead()

    vi.advanceTimersByTime(3500)

    expect(byId(upscaler.id)?.status).toBe('waiting')
    expect(byId(upscaler.id)?.actor?.question?.choices[0]).toEqual({
      label: '4x-UltraSharp',
      hint: 'Recommended',
      cost: 8
    })
    expect(byId(sampler.id)?.change?.summary).toBe('Steps 20 → 30 · KSampler')
    expect(byId(sampler.id)?.actor?.fresh).toBe(true)
    expect(byId(lead.id)?.status).toBe('waiting')
    expect(subtasksOf(lead.id)[0].id).toBe(upscaler.id)

    vi.advanceTimersByTime(RESULT_MS)

    expect(byId(sampler.id)?.actor?.fresh).toBe(false)
  })

  it('goes back to work with the answer, and the lead finishes once every subagent has', () => {
    const { lead, upscaler } = startLead()
    vi.advanceTimersByTime(5000)

    answerActor(upscaler.id, 'RealESRGAN 2×')

    expect(byId(upscaler.id)?.actor?.step).toBe('Adding RealESRGAN 2×…')
    expect(byId(lead.id)?.status).toBe('working')

    vi.advanceTimersByTime(2500)

    expect(byId(upscaler.id)?.change?.summary).toBe(
      'Upscaler → RealESRGAN 2× · VAE Decode +1'
    )
    expect(byId(lead.id)?.status).toBe('done')
    expect(byId(lead.id)?.messages.at(-1)?.text).toBe('All 3 tasks finished.')
  })

  it('keeps a failed subagent on the canvas until it is retried', () => {
    const { lead, prompt } = startLead()
    holdLead(lead.id)

    failActor(prompt.id)

    expect(actorOnCanvas(byId(prompt.id)!)).toBe(true)
    expect(byId(prompt.id)?.actor?.step).toBe('The prompt node is locked.')
    expect(subtasksOf(lead.id)[0].id).toBe(prompt.id)

    retryActor(prompt.id)
    vi.advanceTimersByTime(5000)

    expect(byId(prompt.id)?.status).toBe('done')
  })

  it('lets the tune force any subagent to ask, finish or stop', () => {
    const { lead, sampler, upscaler, prompt } = startLead()
    holdLead(lead.id)

    askActor(sampler.id)
    finishActor(upscaler.id)
    stopActor(prompt.id)

    expect(byId(sampler.id)?.actor?.question?.text).toBe(
      'This changes the look a lot. Go ahead?'
    )
    expect(byId(upscaler.id)?.change?.summary).toBe(
      'Upscaler → 4x-UltraSharp · VAE Decode +1'
    )
    expect(actorOnCanvas(byId(prompt.id)!)).toBe(false)
    expect(byId(lead.id)?.status).toBe('waiting')
  })

  it('adds a follow-up to the same lead with new subagents', () => {
    const { lead } = startLead()

    orchestrate(TAB, 'And the prompt too', DEFAULT_GRAPH, lead.id)

    expect(byId(lead.id)?.subtaskIds).toHaveLength(6)
    expect(chats.value.filter((chat) => chat.subtaskIds)).toHaveLength(1)
  })
})
