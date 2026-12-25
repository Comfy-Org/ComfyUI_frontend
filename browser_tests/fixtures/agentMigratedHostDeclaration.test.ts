// FRONT-5168: what the follower needs to keep a manual edit to a promoted
// control after the Agent's first write migrates a legacy proxyWidgets entry.
// https://linear.app/comfyorg/issue/FRONT-5168
// Browser regression: https://github.com/Comfy-Org/ComfyUI_frontend/pull/25638
//
// The writes below are the unedited comfy-cli output recorded on #25638. The
// host is the real shared-document library at the Cloud pin. Both cases are
// expected to fail until the writer sends the resolved declaration and the
// library applies it together with the values.
import type { WidgetCatalog, WorkflowJSON } from '@comfyorg/comfy-multi-player'
import completeHostWrite from '@e2e/assets/agent/migrated-host-value/agent-host-write-complete.json' with { type: 'json' }
import incrementalHostWrite from '@e2e/assets/agent/migrated-host-value/agent-host-write-incremental.json' with { type: 'json' }
import attachedWorkflow from '@e2e/assets/agent/migrated-host-value/attached-workflow.json' with { type: 'json' }
import workflow from '@e2e/assets/agent/migrated-host-value/workflow.json' with { type: 'json' }
import { HostDoc } from '@e2e/fixtures/agentConversationHostDoc'
import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { z } from 'zod'

import { readDocPromotedWidgets } from '@/workbench/extensions/agent/crdt/agentSubgraphDefinitions'

// Same catalog and op stamping as #25638's
// browser_tests/fixtures/data/agent/agentMigratedHostValue.ts.
const catalog: WidgetCatalog = {
  types: {
    CLIPLoader: { widget_order: ['clip_name', 'type', 'device'] },
    CLIPTextEncode: { widget_order: ['text'] },
    ImageScaleToTotalPixels: {
      widget_order: ['upscale_method', 'megapixels', 'resolution_steps'],
    },
    LoadImage: { widget_order: ['image', 'upload'] },
    LoraLoaderModelOnly: { widget_order: ['lora_name', 'strength_model'] },
    PrimitiveBoolean: { widget_order: ['value'] },
    RandomNoise: { widget_order: ['noise_seed', 'control_after_generate'] },
    UNETLoader: { widget_order: ['unet_name', 'weight_dtype'] },
    VAELoader: { widget_order: ['vae_name'] },
  },
}
const AGENT_ACTOR = 'agent:probe:turn-1'

function insertOp() {
  return {
    op_id: 'a'.repeat(32),
    actor: AGENT_ACTOR,
    base_version: 1,
    stamp: [1, AGENT_ACTOR],
    op: 'insert_workflow',
    workflow: structuredClone<WorkflowJSON>(workflow),
  }
}

// The comfy-cli host write as the agent service sends it: only `stamp` and
// `base_version` are assigned.
function agentWrite(arrival: 'complete' | 'incremental') {
  const op = structuredClone(
    arrival === 'complete' ? completeHostWrite : incrementalHostWrite,
  )
  return { ...op, base_version: 2, stamp: [2, op.actor] }
}

const zRepair = z.object({
  promoted: z.object({
    host_widgets_values: z.array(z.unknown()),
    repair: z.object({
      ids: z.record(
        z.string(),
        z.object({ input: z.string(), links: z.array(z.number()) }),
      ),
    }),
  }),
})

const zProjected = z.object({
  nodes: z.array(
    z.object({
      id: z.union([z.number(), z.string()]),
      type: z.string(),
      widgets_values: z.unknown().optional(),
    }),
  ),
  definitions: z.object({
    subgraphs: z.array(
      z.object({
        id: z.string(),
        inputs: z.array(
          z
            .object({
              id: z.string().optional(),
              name: z.string(),
              type: z.unknown().optional(),
              linkIds: z.array(z.number()).optional(),
            })
            .passthrough(),
        ),
        nodes: z.array(
          z
            .object({
              id: z.union([z.number(), z.string()]),
              type: z.string(),
              inputs: z.array(z.unknown()).optional(),
            })
            .passthrough(),
        ),
        links: z.array(z.unknown()).optional(),
      }),
    ),
  }),
})

function followerDoc(host: HostDoc): Y.Doc {
  const [, catchUp] = host.initialSync()
  const data = z.object({ update_b64: z.string() }).parse(catchUp.data)
  const doc = new Y.Doc()
  Y.applyUpdate(
    doc,
    Uint8Array.from(atob(data.update_b64), (c) => c.charCodeAt(0)),
  )
  return doc
}

function linkId(link: unknown): unknown {
  if (Array.isArray(link)) return link[0]
  return z.object({ id: z.unknown() }).passthrough().parse(link).id
}

describe('FRONT-5168: the first Agent write migrates a legacy promoted seed', () => {
  describe.for(['incremental', 'complete'] as const)('%s', (arrival) => {
    function applyArrival() {
      const host = new HostDoc(
        'workflow-front5168',
        arrival === 'complete' ? workflow : attachedWorkflow,
        catalog,
      )
      const write = agentWrite(arrival)
      const ops = arrival === 'incremental' ? [insertOp(), write] : [write]
      const outcomes = ops.flatMap((op) => host.applyWire([op]).outcomes)
      expect(outcomes.map((o) => o.outcome)).toEqual(ops.map(() => 'applied'))
      const { promoted } = zRepair.parse(write)
      const [[, repair]] = Object.entries(promoted.repair.ids)
      return { host, promoted, repair }
    }

    it(`the repair names the declaration it creates`, () => {
      const { promoted } = applyArrival()
      // What the receiving document lacks and only the writer knows (from
      // object_info): the input name, the socket type, and that the
      // control_after_generate entry has no backing input and is skipped.
      // The field names are the writer owner's choice, so this only checks
      // that the values are present somewhere in the repair.
      const repair = JSON.stringify(promoted.repair)
      expect.soft(repair, 'declared input name').toContain('"noise_seed"')
      expect.soft(repair, 'socket type').toContain('"INT"')
      expect
        .soft(repair, 'disposition of the skipped control')
        .toContain('control_after_generate')
    })

    it(`the document applies the declaration with its link and value`, () => {
      const { host, promoted, repair } = applyArrival()
      const projected = zProjected.parse(host.projection())
      const [definition] = projected.definitions.subgraphs
      const hostNode = projected.nodes.find(
        ({ type }) => type === definition.id,
      )
      expect(hostNode).toBeDefined()
      const source = definition.nodes.find(({ type }) => type === 'RandomNoise')

      const declared = definition.inputs.find(
        ({ name }) => name === 'noise_seed',
      )
      expect.soft(declared, 'noise_seed declaration').toMatchObject({
        id: repair.input,
        type: 'INT',
        linkIds: repair.links,
      })
      expect
        .soft(
          (definition.links ?? []).map(linkId),
          'definition link to RandomNoise',
        )
        .toEqual(expect.arrayContaining(repair.links))
      expect.soft(source?.inputs ?? [], 'RandomNoise backing slot').toEqual([
        expect.objectContaining({
          name: 'noise_seed',
          link: repair.links[0],
        }),
      ])

      // The follower's own read: one promoted name per stored value, in the
      // order the write laid the array out.
      const doc = readDocPromotedWidgets(
        followerDoc(host),
        String(hostNode!.id),
      )
      expect.soft(doc?.valueCount).toBe(promoted.host_widgets_values.length)
      expect
        .soft(doc?.promotedNames)
        .toEqual([
          'text',
          'unet_name',
          'clip_name',
          'vae_name',
          'lora_name',
          'value',
          'noise_seed',
        ])
    })
  })
})
