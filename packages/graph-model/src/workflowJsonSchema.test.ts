import { describe, expect, it } from 'vitest'

import {
  buildWorkflowJsonSchema,
  nextWorkflowJsonSchema,
  workflowJsonSchemaVersion,
} from './workflowJsonSchema'
import committed from './workflowJsonSchema.json'

describe('workflow JSON Schema export', () => {
  it('matches the workflow zod schemas', () => {
    expect(
      nextWorkflowJsonSchema(committed),
      'The workflow zod schema changed. Run `pnpm --filter @comfyorg/graph-model export:workflow-schema` and commit the new export.',
    ).toEqual(committed)
  })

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
      types: [
        'Note',
        'MarkdownNote',
        'Reroute',
        'PrimitiveNode',
        'PrimitiveCombo',
      ],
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
