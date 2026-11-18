import { describe, expect, it } from 'vitest'

import enMain from '@/locales/en/main.json'

import type { NodeTraits } from './canvasAgentPrompts'
import { EXAMPLE_PROMPTS, selectionKind } from './canvasAgentPrompts'

const node = (type: string, extra: Partial<NodeTraits> = {}): NodeTraits => ({
  type,
  hasError: false,
  isOutput: false,
  ...extra
})

describe('example prompts', () => {
  it.for([
    { nodes: [node('KSampler')], kind: 'single' },
    { nodes: [node('KSampler', { hasError: true })], kind: 'error' },
    { nodes: [node('LoadImage', { hasError: true })], kind: 'error' },
    { nodes: [node('LoadImage')], kind: 'media' },
    { nodes: [node('LoadVideo')], kind: 'media' },
    { nodes: [node('CLIPTextEncode')], kind: 'prompt' },
    { nodes: [node('CheckpointLoaderSimple')], kind: 'model' },
    { nodes: [node('VAELoader')], kind: 'model' },
    { nodes: [node('SaveImage', { isOutput: true })], kind: 'output' },
    { nodes: [node('LoadImage'), node('LoadImage')], kind: 'multiple' }
  ] as const)('picks $kind', ({ nodes, kind }) => {
    expect(selectionKind(nodes)).toBe(kind)
  })

  it('has three prompts per kind, each with English copy', () => {
    const copy = enMain.agent.canvas.examples as Record<string, string>
    for (const prompts of Object.values(EXAMPLE_PROMPTS)) {
      expect(prompts).toHaveLength(3)
      for (const { key } of prompts) expect(copy[key]).toBeTruthy()
    }
  })

  it('marks only the build and edit prompts as actions', () => {
    const actions = Object.values(EXAMPLE_PROMPTS)
      .flat()
      .filter((p) => p.action)
      .map((p) => p.key)
    expect(actions).toHaveLength(6)
    expect(actions).toEqual(
      expect.arrayContaining([
        'upscale',
        'editImage',
        'animate',
        'buildAround',
        'combine',
        'fixError'
      ])
    )
  })
})
