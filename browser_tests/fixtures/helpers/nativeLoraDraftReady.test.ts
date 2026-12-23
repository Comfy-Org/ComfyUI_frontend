import { zComfyWorkflow } from '@comfyorg/graph-model/workflowSchema'
import nativeWorkflow from '@e2e/assets/inputs/native_lora_model.json'
import { nativeLoraDraftReady } from '@e2e/fixtures/helpers/nativeLoraDraftReady'
import { fromPartial } from '@total-typescript/shoehorn'
import { afterEach, assert, describe, expect, it, vi } from 'vitest'

import { hashPath } from '@/platform/workflow/persistence/base/hashUtil'
import type { ComfyApp } from '@/scripts/app'

const path = 'workflows/native-draft-readiness.json'
const pointerKey = 'Comfy.Workflow.ActivePath:draft-readiness-test'
const payloadKey = `Comfy.Workflow.Draft.v2:personal:${hashPath(path)}`
const otherPayloadKey = `Comfy.Workflow.Draft.v2:personal:${hashPath('workflows/other.json')}`
const subjectPayloadKey = `Comfy.Workflow.Draft.v2:user-1:personal:${hashPath(path)}`
const otherSubjectPayloadKey = `Comfy.Workflow.Draft.v2:user-2:personal:${hashPath(path)}`

function captureDraftReadiness(subject?: string) {
  const expected = zComfyWorkflow.parse(nativeWorkflow)
  const lora = expected.nodes.find((node) => node.type === 'LoadLoraModel')
  assert.exists(lora)
  lora.widgets_values = [1, 'native-lora-e2e/A.safetensors', 1, false]
  vi.stubGlobal(
    'app',
    fromPartial<ComfyApp>({
      api: { clientId: 'draft-readiness-test' },
    }),
  )
  sessionStorage.setItem(
    pointerKey,
    JSON.stringify({ path, workspaceId: 'personal' }),
  )
  return {
    expected,
    isReady: () =>
      nativeLoraDraftReady({
        path,
        draftKey: hashPath(path),
        expected,
        subject,
      }),
  }
}

describe('native LoRA draft widget readiness', () => {
  afterEach(() => {
    sessionStorage.removeItem(pointerKey)
    localStorage.removeItem(payloadKey)
    localStorage.removeItem(otherPayloadKey)
    localStorage.removeItem(subjectPayloadKey)
    localStorage.removeItem(otherSubjectPayloadKey)
  })

  it('accepts the edited values from a subject-scoped cloud draft', async () => {
    const { expected, isReady } = captureDraftReadiness('user-1')
    localStorage.setItem(
      subjectPayloadKey,
      JSON.stringify({ data: JSON.stringify(expected), updatedAt: 1 }),
    )

    expect(await isReady()).toBe(true)
  })

  it('does not accept another subject draft with the same edited values', async () => {
    const { expected, isReady } = captureDraftReadiness('user-1')
    localStorage.setItem(
      otherSubjectPayloadKey,
      JSON.stringify({ data: JSON.stringify(expected), updatedAt: 1 }),
    )

    expect(await isReady()).toBe(false)
  })

  it('does not accept another workflow draft with the same edited values', async () => {
    const { expected, isReady } = captureDraftReadiness()
    localStorage.setItem(
      otherPayloadKey,
      JSON.stringify({ data: JSON.stringify(expected), updatedAt: 100 }),
    )

    expect(await isReady()).toBe(false)
  })

  it('does not accept a newer draft that still contains the old toggle value', async () => {
    const { expected, isReady } = captureDraftReadiness()
    const stale = structuredClone(expected)
    const lora = stale.nodes.find((node) => node.type === 'LoadLoraModel')
    assert.exists(lora)
    lora.widgets_values = [1, 'native-lora-e2e/A.safetensors', 1, true]
    localStorage.setItem(
      payloadKey,
      JSON.stringify({ data: JSON.stringify(stale), updatedAt: 1000 }),
    )

    expect(await isReady()).toBe(false)
  })

  it.for(['not json', 'null', '{"data":"not json"}'])(
    'treats malformed payload %s as not persisted',
    async (payload) => {
      const { isReady } = captureDraftReadiness()
      localStorage.setItem(payloadKey, payload)

      expect(await isReady()).toBe(false)
    },
  )

  it('accepts the same node values serialized in a different order', async () => {
    const { expected, isReady } = captureDraftReadiness()
    const persisted = structuredClone(expected)
    persisted.nodes.reverse()
    localStorage.setItem(
      payloadKey,
      JSON.stringify({ data: JSON.stringify(persisted) }),
    )

    expect(await isReady()).toBe(true)
  })

  it('accepts the edited widget values without requiring identical node geometry', async () => {
    const { expected, isReady } = captureDraftReadiness()
    const persisted = structuredClone(expected)
    persisted.nodes[0].pos = [400, 600]
    persisted.nodes[0].size = [450, 700]
    localStorage.setItem(
      payloadKey,
      JSON.stringify({ data: JSON.stringify(persisted), updatedAt: 1 }),
    )

    expect(await isReady()).toBe(true)
  })
})
