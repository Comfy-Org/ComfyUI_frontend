import { z } from 'zod'

import { FrontendOnlyNodeType } from './frontendOnlyNodes'
import { zComfyWorkflow, zComfyWorkflow1 } from './workflowSchema'

const ID_PREFIX = 'urn:comfyorg:schema:workflow'

const zWorkflowJsonSchemaHeader = z.object({
  $id: z.string().regex(new RegExp(`^${ID_PREFIX}:v\\d+$`)),
})

type WorkflowJsonSchema = z.infer<typeof zWorkflowJsonSchemaHeader> &
  Record<string, unknown>

function embeddedSchema(schema: z.ZodType, id: string) {
  const { $schema: _, ...body } = z.toJSONSchema(schema, {
    io: 'input',
    unrepresentable: 'any',
    target: 'draft-2020-12',
    reused: 'ref',
  })
  return { $id: id, ...body }
}

/** The workflow JSON Schema that `validateComfyWorkflow` enforces, at a version. */
export function buildWorkflowJsonSchema(version: number): WorkflowJsonSchema {
  const id = `${ID_PREFIX}:v${version}`
  const workflow1Id = `${id}:workflow-1.0`
  const workflow04Id = `${id}:workflow-0.4`
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    $id: id,
    title: 'ComfyUI workflow',
    type: 'object',
    required: ['version'],
    properties: { version: { type: 'number' } },
    anyOf: [
      { properties: { version: { const: 1 } }, $ref: workflow1Id },
      { properties: { version: { not: { const: 1 } } }, $ref: workflow04Id },
    ],
    'x-frontendOnlyNodes': {
      description:
        'Node types the frontend defines itself. A node set check skips them in top-level nodes and in every definitions.subgraphs[].nodes.',
      types: Object.values(FrontendOnlyNodeType),
      subgraphTypesFrom: '/definitions/subgraphs/*/id',
    },
    $defs: {
      workflow1: embeddedSchema(zComfyWorkflow1, workflow1Id),
      workflow04: embeddedSchema(zComfyWorkflow, workflow04Id),
    },
  }
}

export function workflowJsonSchemaVersion(schema: WorkflowJsonSchema): number {
  return Number(schema.$id.slice(`${ID_PREFIX}:v`.length))
}

/** The export to commit: the committed one when unchanged, else the next version. Throws on a broken export. */
export function nextWorkflowJsonSchema(committed: unknown): WorkflowJsonSchema {
  if (committed === undefined) return buildWorkflowJsonSchema(1)
  const version = workflowJsonSchemaVersion(
    zWorkflowJsonSchemaHeader.parse(committed),
  )
  if (!Number.isSafeInteger(version + 1)) {
    throw new Error(
      `Workflow JSON Schema version ${version} cannot be increased`,
    )
  }
  const rebuilt = buildWorkflowJsonSchema(version)
  return JSON.stringify(rebuilt) === JSON.stringify(committed)
    ? rebuilt
    : buildWorkflowJsonSchema(version + 1)
}
