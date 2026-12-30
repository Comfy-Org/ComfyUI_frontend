import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import {
  buildWorkflowJsonSchema,
  nextWorkflowJsonSchema,
  workflowJsonSchemaVersion,
} from './workflowJsonSchema'
import committed from './workflowJsonSchema.json'
import { zComfyNode } from './workflowSchema'

describe('workflow JSON Schema export', () => {
  it('matches the workflow zod schemas', () => {
    expect(
      nextWorkflowJsonSchema(committed),
      'The workflow zod schema changed. Run `pnpm --filter @comfyorg/graph-model export:workflow-schema` and commit the new export.',
    ).toEqual(committed)
  })

  it.for([
    { mode: ' 004 ', accepted: true },
    { mode: '5', accepted: false },
  ])(
    'exports runtime string mode constraints for "$mode"',
    ({ mode, accepted }) => {
      const exported = z.toJSONSchema(zComfyNode.shape.mode, {
        io: 'input',
        unrepresentable: 'any',
      })
      const pattern = z
        .string()
        .parse(
          exported.anyOf?.find((branch) => branch.type === 'string')?.pattern,
        )

      expect({
        runtime: zComfyNode.shape.mode.safeParse(mode).success,
        exported: new RegExp(pattern).test(mode),
      }).toEqual({ runtime: accepted, exported: accepted })
    },
  )

  it.for([
    { committed: undefined, version: 1 },
    { committed: buildWorkflowJsonSchema(3), version: 3 },
    { committed: { ...buildWorkflowJsonSchema(3), $defs: {} }, version: 4 },
  ])(
    'exports version $version from $committed.$id',
    ({ committed, version }) => {
      expect(workflowJsonSchemaVersion(nextWorkflowJsonSchema(committed))).toBe(
        version,
      )
    },
  )

  it('lists the node types the frontend registers itself', () => {
    expect(committed['x-frontendOnlyNodes']).toEqual({
      description: expect.any(String),
      types: ['Note', 'MarkdownNote', 'Reroute', 'PrimitiveNode'],
      subgraphTypesFrom: '/definitions/subgraphs/*/id',
    })
  })

  it('uses only patterns that an RE2 engine can compile', () => {
    const patterns = [
      ...JSON.stringify(committed).matchAll(/"pattern":"((?:[^"\\]|\\.)*)"/g),
    ].map(([, pattern]) => JSON.parse(`"${pattern}"`))

    expect(patterns.length).toBeGreaterThan(5)
    for (const pattern of patterns) {
      expect(pattern).not.toMatch(/\(\?<?[=!]|\\[1-9]/)
    }
  })

  it.for([
    { name: 'without a versioned $id', committed: { title: 'not an export' } },
    {
      name: 'whose version cannot be increased',
      committed: { $id: 'urn:comfyorg:schema:workflow:v9007199254740991' },
    },
  ])('refuses an export $name', ({ committed }) => {
    expect(() => nextWorkflowJsonSchema(committed)).toThrow()
  })
})
