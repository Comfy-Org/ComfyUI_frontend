import { beforeEach, describe, expect, it } from 'vitest'

import { ComfyNodeDefImpl } from '@/core/graph/nodeDef/ComfyNodeDefImpl'
import type { ComfyNodeDef } from '@comfyorg/object-info-parser'
import { resolveEssentialTileNodeDef } from '@/composables/useEssentialTileNodeDef'
import { useNodeDefStore } from '@/stores/nodeDefStore'
import { BLUEPRINT_TYPE_PREFIX } from '@/utils/blueprintUtils'

const BLUEPRINT_NAME = 'Text to Image (Z-Image-Turbo)'

function nodeDef(overrides: Partial<ComfyNodeDef>): ComfyNodeDef {
  return {
    name: 'TestNode',
    display_name: 'Test Node',
    category: 'test',
    python_module: 'nodes',
    description: '',
    input: {},
    output: [],
    output_is_list: [],
    output_name: [],
    output_node: false,
    ...overrides
  }
}

describe('resolveEssentialTileNodeDef', () => {
  let store: ReturnType<typeof useNodeDefStore>

  beforeEach(() => {
    store = useNodeDefStore()
    store.registerBlueprintNodeDef(
      new ComfyNodeDefImpl(
        nodeDef({
          name: BLUEPRINT_TYPE_PREFIX + BLUEPRINT_NAME,
          display_name: BLUEPRINT_NAME,
          category: 'Subgraph Blueprints'
        })
      )
    )
  })

  it('resolves a blueprint tile to the blueprint definition', () => {
    const resolved = resolveEssentialTileNodeDef(
      { nodeName: BLUEPRINT_TYPE_PREFIX + BLUEPRINT_NAME },
      store
    )

    expect(resolved?.name).toBe(BLUEPRINT_TYPE_PREFIX + BLUEPRINT_NAME)
  })

  it('ignores a workflow subgraph that shares the blueprint display name', () => {
    // Opening the matching template registers its own subgraph under the
    // same display name; the tile must still add the blueprint.
    store.addNodeDef(
      nodeDef({
        name: 'f2fdebf6-5d3f-4b8e-9c1a-0a6a0b7d2c11',
        display_name: BLUEPRINT_NAME,
        category: 'subgraph'
      })
    )

    const resolved = resolveEssentialTileNodeDef(
      { nodeName: BLUEPRINT_TYPE_PREFIX + BLUEPRINT_NAME },
      store
    )

    expect(resolved?.name).toBe(BLUEPRINT_TYPE_PREFIX + BLUEPRINT_NAME)
  })

  it('resolves a blueprint tile by display name when the file name differs', () => {
    store.registerBlueprintNodeDef(
      new ComfyNodeDefImpl(
        nodeDef({
          name: BLUEPRINT_TYPE_PREFIX + 'local-Prompt Enhance',
          display_name: 'Prompt Enhance',
          category: 'Subgraph Blueprints'
        })
      )
    )

    const resolved = resolveEssentialTileNodeDef(
      { nodeName: BLUEPRINT_TYPE_PREFIX + 'Prompt Enhance' },
      store
    )

    expect(resolved?.name).toBe(BLUEPRINT_TYPE_PREFIX + 'local-Prompt Enhance')
  })

  it('resolves a regular node tile by class name', () => {
    store.addNodeDef(nodeDef({ name: 'LoadImage', display_name: 'Load Image' }))

    const resolved = resolveEssentialTileNodeDef(
      { nodeName: 'LoadImage' },
      store
    )

    expect(resolved?.name).toBe('LoadImage')
  })
})
