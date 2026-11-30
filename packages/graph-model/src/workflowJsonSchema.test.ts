import { describe, expect, it } from 'vitest'

import {
  buildWorkflowJsonSchema,
  nextWorkflowJsonSchema,
  workflowJsonSchemaVersion
} from './workflowJsonSchema'
import committed from './workflowJsonSchema.json'

describe('workflow JSON Schema export', () => {
  it('matches the workflow zod schemas', () => {
    expect(
      nextWorkflowJsonSchema(committed),
      'The workflow zod schema changed. Run `pnpm --filter @comfyorg/graph-model export:workflow-schema` and commit the new export.'
    ).toEqual(committed)
  })

  it.for([
    { committed: undefined, version: 1 },
    { committed: buildWorkflowJsonSchema(3), version: 3 },
    { committed: { ...buildWorkflowJsonSchema(3), $defs: {} }, version: 4 }
  ])(
    'exports version $version from $committed.$id',
    ({ committed, version }) => {
      expect(workflowJsonSchemaVersion(nextWorkflowJsonSchema(committed))).toBe(
        version
      )
    }
  )

  it('refuses an export without a versioned $id', () => {
    expect(() => nextWorkflowJsonSchema({ title: 'not an export' })).toThrow()
  })
})
