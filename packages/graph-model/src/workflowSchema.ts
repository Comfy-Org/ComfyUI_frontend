import { z } from 'zod'
import { fromZodError } from 'zod-validation-error'

import { canonicalLinkIdPattern, parseLinkId, toLinkId } from './linkId'
import type { LinkPresentation } from './linkPresentation'
import type { NodeProperty } from './nodeProperty'
import { toRerouteId } from './rerouteId'
import type {
  ClipboardItems,
  ExportedSubgraph,
  RendererType,
} from './serialisation'
import { isWidgetValue } from './widgets'
import type { TWidgetValue } from './widgets'

const zRendererType = z.enum([
  'LG',
  'Vue',
  'Vue-corrected',
]) satisfies z.ZodType<RendererType>

export const zNodeId = z.union([z.number().int(), z.string()])
const zNodeInputName = z.string()

export type WorkflowId = string
const PARSE_INT_SPACES = [
  0x09, 0x0b, 0x0c, 0x20, 0xa0, 0x1680, 0x2000, 0x2001, 0x2002, 0x2003, 0x2004,
  0x2005, 0x2006, 0x2007, 0x2008, 0x2009, 0x200a, 0x202f, 0x205f, 0x3000,
  0xfeff,
]
  .map((codePoint) => String.fromCodePoint(codePoint))
  .join('')

const parseIntPrefixPattern = new RegExp(
  `^[\\n\\r${PARSE_INT_SPACES}]*[+-]?(?:0[xX][0-9a-fA-F]|0(?:[^xX]|$)|[1-9])`,
)

const zSlotIndex = z.union([
  z.number().int(),
  z
    .string()
    .regex(parseIntPrefixPattern, 'Invalid number')
    .transform((val) => parseInt(val))
    .refine((val) => !isNaN(val), {
      message: 'Invalid number',
    }),
])

const zDataType = z.union([z.string(), z.array(z.string()), z.number()])

const zVector2 = z.union([
  z
    .object({ 0: z.number(), 1: z.number() })
    .passthrough()
    .transform((v) => [v[0], v[1]] as [number, number]),
  z.tuple([z.number(), z.number()]),
])

export const zModelFile = z.object({
  name: z.string(),
  url: z.string().url(),
  hash: z.string().optional(),
  hash_type: z.string().optional(),
  directory: z.string(),
})

export const zDeclaredModelFile = z.object({
  name: z.string(),
  url: z.string().optional(),
  hash: z.string().optional(),
  hash_type: z.string().optional(),
  directory: z.string().optional(),
})

const zGraphState = z
  .object({
    lastGroupId: z.number(),
    lastNodeId: z.number(),
    lastLinkId: z.number(),
    lastRerouteId: z.number(),
  })
  .passthrough()

const zComfyLinkSlots = {
  linkId: z.number(),
  sourceNodeId: zNodeId,
  sourceOutputSlot: zSlotIndex,
  targetNodeId: zNodeId,
  targetInputSlot: zSlotIndex,
  dataType: zDataType,
}

export const zComfyLink = z.tuple([
  zComfyLinkSlots.linkId,
  zComfyLinkSlots.sourceNodeId,
  zComfyLinkSlots.sourceOutputSlot,
  zComfyLinkSlots.targetNodeId,
  zComfyLinkSlots.targetInputSlot,
  zComfyLinkSlots.dataType,
])

const zComfyLinkExtension = z
  .object({
    id: z.number(),
    parentId: z.number(),
  })
  .passthrough()

const zLinkPresentationFields = {
  hidden: z.boolean().optional(),
  label: z.string().optional(),
} satisfies { [K in keyof LinkPresentation]-?: z.ZodType<LinkPresentation[K]> }

const zComfyLinkPresentation = z.object(zLinkPresentationFields).passthrough()

const zComfyLinkObject = z
  .object({
    id: z.number(),
    origin_id: zNodeId,
    origin_slot: zSlotIndex,
    target_id: zNodeId,
    target_slot: zSlotIndex,
    type: zDataType,
    parentId: z.number().optional(),
    ...zLinkPresentationFields,
  })
  .passthrough()

const zReroute = z
  .object({
    id: z.number(),
    parentId: z.number().optional(),
    pos: zVector2,
    linkIds: z.array(z.number()).nullish(),
    floating: z
      .object({
        slotType: z.enum(['input', 'output']),
      })
      .optional(),
  })
  .passthrough()

const zNodeOutput = z
  .object({
    name: z.string(),
    type: zDataType,
    links: z.array(z.number()).nullable().optional(),
    slot_index: zSlotIndex.optional(),
  })
  .passthrough()

const zNodeInput = z
  .object({
    name: zNodeInputName,
    type: zDataType,
    link: z.number().nullable().optional(),
    slot_index: zSlotIndex.optional(),
  })
  .passthrough()

const zFlags = z
  .object({
    collapsed: z.boolean().optional(),
    pinned: z.boolean().optional(),
    allow_interaction: z.boolean().optional(),
    horizontal: z.boolean().optional(),
    skip_repeated_outputs: z.boolean().optional(),
    fullResolutionPreview: z.boolean().optional(),
  })
  .passthrough()

const repoLikeIdPattern = /^[a-zA-Z0-9](?:[a-zA-Z0-9._-]*[a-zA-Z0-9])?$/
const githubUsernamePattern = /^(?!-)(?!.*--)[a-zA-Z0-9-]+(?<!-)$/
const gitHashPattern = /^[0-9a-fA-F]{4,40}$/
const semverPattern =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([\da-z-]+(?:\.[\da-z-]+)*))?(?:\+([\da-z-]+(?:\.[\da-z-]+)*))?$/

const zRepoLikeId = z
  .string()
  .min(1)
  .max(100)
  .regex(repoLikeIdPattern, {
    message: "ID can only contain ASCII letters, digits, '_', '-', and '.'",
  })
  .refine((id) => !/^[_\-.]|[_\-.]$/.test(id), {
    message: "ID must not start or end with '_', '-', or '.'",
  })

const zCnrId = zRepoLikeId
const zGithubRepoName = zRepoLikeId

const zGithubUsername = z
  .string()
  .min(1)
  .max(39)
  .regex(githubUsernamePattern, 'Invalid GitHub username/org')

const zAuxId = z
  .string()
  .regex(/^[^/]{1,39}\/[^/]{1,100}$/, 'Invalid aux_id length')
  .regex(
    /^[a-zA-Z0-9]+(?:-[a-zA-Z0-9]+)*\/[a-zA-Z0-9](?:[a-zA-Z0-9._-]*[a-zA-Z0-9])?$/,
    "Invalid format. Must be 'github-user/repo-name'",
  )
  .transform((id) => id.split('/'))
  .refine(
    ([username, repo]) =>
      zGithubUsername.safeParse(username).success &&
      zGithubRepoName.safeParse(repo).success,
    "Invalid aux_id: Must be valid 'github-username/github-repo-name'",
  )
  .transform(([username, repo]) => `${username}/${repo}`)

const zGitHash = z.string().superRefine((val: string, ctx) => {
  if (!gitHashPattern.test(val)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: `Node pack version has invalid Git commit hash: "${val}"`,
    })
  }
})
const zSemVer = z.string().superRefine((val: string, ctx) => {
  if (!semverPattern.test(val)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: `Node pack version has invalid semantic version: "${val}"`,
    })
  }
})
const versionInputPattern = new RegExp(
  `^v?(?:${semverPattern.source.slice(1, -1)}|${gitHashPattern.source.slice(1, -1)})$`,
)
const zVersion = z.union([
  z
    .string()
    .regex(versionInputPattern, 'Invalid node pack version')
    .transform((ver) => ver.replace(/^v/, ''))
    .pipe(z.union([zSemVer, zGitHash])),
  z.literal('unknown'),
])

const zNodeProperty = z.union([
  z.string(),
  z.number(),
  z.boolean(),
  z.null(),
  z.record(z.string(), z.unknown()),
  z.array(z.unknown()),
]) satisfies z.ZodType<NodeProperty>

const zProperties = z
  .object({
    ['Node name for S&R']: z.string().optional(),
    cnr_id: zCnrId.optional(),
    aux_id: zAuxId.optional(),
    ver: zVersion.optional(),
    models: z.array(zModelFile).optional(),
  })
  .catchall(zNodeProperty.optional())

const zWidgetValue = z.custom<TWidgetValue>(isWidgetValue)
const zWidgetValues: z.ZodType<TWidgetValue[] | Record<string, TWidgetValue>> =
  z.union([z.array(zWidgetValue), z.record(z.string(), zWidgetValue)])
const MAX_CLIPBOARD_WIDGET_VALUES = 10_000

function hasSupportedClipboardWidgetValuesLength(
  values: z.output<typeof zWidgetValues> | undefined,
): boolean {
  if (!values || Array.isArray(values)) return true
  return (
    typeof values.length !== 'number' ||
    values.length <= MAX_CLIPBOARD_WIDGET_VALUES
  )
}

function isArrayLikeLength(value: TWidgetValue): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

function normalizeClipboardWidgetValues(
  values: z.output<typeof zWidgetValues> | undefined,
): TWidgetValue[] | undefined {
  if (!values || Array.isArray(values)) return values
  const length = values.length
  if (!isArrayLikeLength(length)) return []
  const normalized: TWidgetValue[] = []
  normalized.length = length
  for (const [key, value] of Object.entries(values)) {
    const index = Number(key)
    if (Number.isInteger(index) && index >= 0 && index < length)
      normalized[index] = value
  }
  return normalized
}

function normalizeClipboardNodeWidgets<
  T extends { widgets_values?: z.output<typeof zWidgetValues> },
>(node: T) {
  const values = node.widgets_values
  if (values && !Array.isArray(values) && typeof values.length !== 'number') {
    return {
      ...node,
      widgets_values: values as unknown as TWidgetValue[],
      widgets_values_named: { ...values },
    }
  }
  return { ...node, widgets_values: normalizeClipboardWidgetValues(values) }
}

export const zComfyNode = z
  .object({
    id: zNodeId,
    type: z.string(),
    pos: zVector2,
    size: zVector2,
    flags: zFlags,
    order: z.number(),
    mode: z.number(),
    inputs: z.array(zNodeInput).optional(),
    outputs: z.array(zNodeOutput).optional(),
    properties: zProperties,
    widgets_values: zWidgetValues.optional(),
    color: z.string().optional(),
    bgcolor: z.string().optional(),
  })
  .passthrough()

const zSubgraphIO = zNodeInput.extend({
  id: z.guid(),
  type: z.string(),
  linkIds: z.array(z.number()).optional(),
})

const zSubgraphInstance = z
  .object({
    id: zNodeId,
    type: z.guid(),
    pos: zVector2,
    size: zVector2,
    flags: zFlags,
    order: z.number(),
    mode: z.number(),
    inputs: z.array(zSubgraphIO).optional(),
    outputs: z.array(zSubgraphIO).optional(),
    widgets_values: zWidgetValues.optional(),
    color: z.string().optional(),
    bgcolor: z.string().optional(),
  })
  .passthrough()

export const zGroup = z
  .object({
    id: z.number().optional(),
    title: z.string(),
    bounding: z.tuple([z.number(), z.number(), z.number(), z.number()]),
    color: z.string().optional(),
    font_size: z.number().optional(),
    locked: z.boolean().optional(),
  })
  .passthrough()

const zDS = z
  .object({
    scale: z.number(),
    offset: zVector2,
  })
  .passthrough()

const zConfig = z
  .object({
    links_ontop: z.boolean().optional(),
    align_to_grid: z.boolean().optional(),
  })
  .passthrough()

const zExtra = z
  .object({
    ds: zDS.optional(),
    frontendVersion: z.string().optional(),
    linkExtensions: z.array(zComfyLinkExtension).optional(),
    linkPresentation: z
      .record(
        z
          .string()
          .regex(canonicalLinkIdPattern)
          .refine((value) => parseLinkId(value) !== undefined, {
            message: 'Expected a canonical integer link ID',
          }),
        zComfyLinkPresentation,
      )
      .optional(),
    outputNamesVersion: z.number().int().optional(),
    reroutes: z.array(zReroute).optional(),
    workflowRendererVersion: zRendererType.optional(),
    BlueprintDescription: z.string().optional(),
    BlueprintSearchAliases: z.array(z.string()).optional(),
    linearMode: z.boolean().optional(),
    linearData: z
      .object({
        inputs: z
          .array(
            z.union([
              z.tuple([
                zNodeId,
                z.string(),
                z.object({ height: z.number().optional() }).passthrough(),
              ]),
              z.tuple([zNodeId, z.string()]),
            ]),
          )
          .optional(),
        outputs: z.array(zNodeId).optional(),
      })
      .optional(),
  })
  .passthrough()

const zGraphDefinitions = z.object({
  subgraphs: z.lazy(() => z.array(zSubgraphDefinition)),
})

const zBaseExportableGraph = z.object({
  id: z.guid().optional(),
  revision: z.number().optional(),
  config: zConfig.optional().nullable(),
  subgraphs: z.array(zSubgraphInstance).optional(),
})

/** Schema version 0.4 */
export const zComfyWorkflow = zBaseExportableGraph
  .extend({
    id: z.guid().optional(),
    revision: z.number().optional(),
    last_node_id: zNodeId,
    last_link_id: z.number(),
    nodes: z.array(zComfyNode),
    links: z.array(zComfyLink),
    floatingLinks: z.array(zComfyLinkObject).optional(),
    groups: z.array(zGroup).optional(),
    config: zConfig.optional().nullable(),
    extra: zExtra.optional().nullable(),
    version: z.number(),
    models: z.array(zModelFile).optional(),
    definitions: zGraphDefinitions.optional(),
  })
  .passthrough()

interface ComfyWorkflow1BaseType {
  id?: string
  revision?: number
  version: 1
  models?: z.infer<typeof zModelFile>[]
  state: z.infer<typeof zGraphState>
}

interface ComfyWorkflow1BaseInput extends ComfyWorkflow1BaseType {
  groups?: z.input<typeof zGroup>[]
  nodes: z.input<typeof zComfyNode>[]
  links?: z.input<typeof zComfyLinkObject>[]
  floatingLinks?: z.input<typeof zComfyLinkObject>[]
  reroutes?: z.input<typeof zReroute>[]
  definitions?: {
    subgraphs: SubgraphDefinitionBase<ComfyWorkflow1BaseInput>[]
  }
}

interface ComfyWorkflow1BaseOutput extends ComfyWorkflow1BaseType {
  groups?: z.output<typeof zGroup>[]
  nodes: z.output<typeof zComfyNode>[]
  links?: z.output<typeof zComfyLinkObject>[]
  floatingLinks?: z.output<typeof zComfyLinkObject>[]
  reroutes?: z.output<typeof zReroute>[]
  definitions?: {
    subgraphs: SubgraphDefinitionBase<ComfyWorkflow1BaseOutput>[]
  }
}

export const zComfyWorkflow1 = zBaseExportableGraph
  .extend({
    id: z.guid().optional(),
    revision: z.number().optional(),
    version: z.literal(1),
    config: zConfig.optional().nullable(),
    state: zGraphState,
    groups: z.array(zGroup).optional(),
    nodes: z.array(zComfyNode),
    links: z.array(zComfyLinkObject).optional(),
    floatingLinks: z.array(zComfyLinkObject).optional(),
    reroutes: z.array(zReroute).optional(),
    extra: zExtra.optional().nullable(),
    models: z.array(zModelFile).optional(),
    definitions: z
      .object({
        subgraphs: z.lazy(
          (): z.ZodArray<
            z.ZodType<
              SubgraphDefinitionBase<ComfyWorkflow1BaseOutput>,
              SubgraphDefinitionBase<ComfyWorkflow1BaseInput>
            >
          > => z.array(zSubgraphDefinition),
        ),
      })
      .optional(),
  })
  .passthrough()

const zExportedSubgraphIONode = z.object({
  id: zNodeId,
  bounding: z.tuple([z.number(), z.number(), z.number(), z.number()]),
  pinned: z.boolean().optional(),
})

const zExposedWidget = z.object({
  id: z.string(),
  name: z.string(),
})

interface SubgraphDefinitionBase<
  T extends ComfyWorkflow1BaseInput | ComfyWorkflow1BaseOutput,
> {
  id: string
  revision: number
  name: string
  description?: string
  category?: string
  essentials_category?: string
  extra?: T extends ComfyWorkflow1BaseInput
    ? z.input<typeof zExtra> | null
    : z.output<typeof zExtra> | null

  inputNode: T extends ComfyWorkflow1BaseInput
    ? z.input<typeof zExportedSubgraphIONode>
    : z.output<typeof zExportedSubgraphIONode>
  outputNode: T extends ComfyWorkflow1BaseInput
    ? z.input<typeof zExportedSubgraphIONode>
    : z.output<typeof zExportedSubgraphIONode>
  inputs?: T extends ComfyWorkflow1BaseInput
    ? z.input<typeof zSubgraphIO>[]
    : z.output<typeof zSubgraphIO>[]
  outputs?: T extends ComfyWorkflow1BaseInput
    ? z.input<typeof zSubgraphIO>[]
    : z.output<typeof zSubgraphIO>[]
  widgets?: T extends ComfyWorkflow1BaseInput
    ? z.input<typeof zExposedWidget>[]
    : z.output<typeof zExposedWidget>[]
  definitions?: {
    subgraphs: SubgraphDefinitionBase<T>[]
  }
}

const zSubgraphDefinition = zComfyWorkflow1
  .extend({
    id: z.guid(),
    revision: z.number(),
    name: z.string(),
    description: z.string().optional(),
    category: z.string().optional(),
    essentials_category: z.string().optional(),
    inputNode: zExportedSubgraphIONode,
    outputNode: zExportedSubgraphIONode,

    inputs: z.array(zSubgraphIO).optional(),
    outputs: z.array(zSubgraphIO).optional(),
    widgets: z.array(zExposedWidget).optional(),
    definitions: z
      .object({
        subgraphs: z.lazy(
          (): z.ZodArray<
            z.ZodType<
              SubgraphDefinitionBase<ComfyWorkflow1BaseInput>,
              SubgraphDefinitionBase<ComfyWorkflow1BaseInput>
            >
          > => zSubgraphDefinition.array(),
        ),
      })
      .optional(),
  })
  .passthrough()

const zRecord = z.object({}).passthrough()

export const zSparseSubgraphDefinition = z
  .object({
    id: z.guid(),
    inputs: z
      .array(zSubgraphIO.pick({ name: true, linkIds: true }).passthrough())
      .optional(),
    nodes: z
      .array(z.object({ inputs: z.array(zRecord).optional() }).passthrough())
      .optional(),
    links: z.array(zRecord).optional(),
    get definitions(): z.ZodOptional<
      z.ZodObject<
        {
          subgraphs: z.ZodOptional<z.ZodArray<typeof zSparseSubgraphDefinition>>
        },
        z.core.$loose
      >
    > {
      return z
        .object({ subgraphs: z.array(zSparseSubgraphDefinition).optional() })
        .passthrough()
        .optional()
    },
  })
  .passthrough()

const zClipboardNode = zComfyNode
  .extend({
    properties: z.record(z.string(), zNodeProperty.optional()).default({}),
  })
  .refine(
    (node) => hasSupportedClipboardWidgetValuesLength(node.widgets_values),
    {
      path: ['widgets_values'],
      message: 'Clipboard widget values length is too large',
    },
  )
  .transform(normalizeClipboardNodeWidgets)

const zClipboardSubgraphInstance = zSubgraphInstance
  .refine(
    (node) => hasSupportedClipboardWidgetValuesLength(node.widgets_values),
    {
      path: ['widgets_values'],
      message: 'Clipboard widget values length is too large',
    },
  )
  .transform(normalizeClipboardNodeWidgets)

const zClipboardGroup = zGroup.transform((group) => ({
  ...group,
  id: group.id ?? -1,
}))
const zClipboardReroute = zReroute.transform((reroute) => ({
  ...reroute,
  linkIds: reroute.linkIds ?? [],
}))

interface ClipboardSubgraphInput extends Omit<
  z.input<typeof zSubgraphDefinition>,
  'groups' | 'nodes' | 'reroutes' | 'subgraphs' | 'definitions'
> {
  groups?: z.input<typeof zClipboardGroup>[]
  nodes: z.input<typeof zClipboardNode>[]
  reroutes?: z.input<typeof zClipboardReroute>[]
  subgraphs?: z.input<typeof zClipboardSubgraphInstance>[]
  definitions?: { subgraphs: ClipboardSubgraphInput[] }
}

const zClipboardSubgraphDefinition: z.ZodType<
  ExportedSubgraph,
  ClipboardSubgraphInput
> = zSubgraphDefinition
  .extend({
    groups: z.array(zClipboardGroup).optional(),
    nodes: z.array(zClipboardNode),
    reroutes: z.array(zClipboardReroute).optional(),
    subgraphs: z.array(zClipboardSubgraphInstance).optional(),
    definitions: z
      .object({
        subgraphs: z.lazy(() => z.array(zClipboardSubgraphDefinition)),
      })
      .optional(),
  })
  .transform(({ config, extra, ...subgraph }) => {
    const normalizedExtra = extra
      ? {
          ...extra,
          reroutes: extra.reroutes?.map((reroute) => ({
            ...reroute,
            linkIds: reroute.linkIds ?? [],
          })),
          linkExtensions: extra.linkExtensions?.map((link) => ({
            ...link,
            id: toLinkId(link.id),
            parentId: toRerouteId(link.parentId),
          })),
        }
      : undefined
    return {
      ...subgraph,
      config: config ?? undefined,
      extra: normalizedExtra,
    }
  })

const zClipboardItemsSchema = z
  .object({
    nodes: z.array(zClipboardNode).optional(),
    groups: z.array(zClipboardGroup).optional(),
    reroutes: z.array(zClipboardReroute).optional(),
    links: z.array(zComfyLinkObject).optional(),
    subgraphs: z.array(zClipboardSubgraphDefinition).optional(),
  })
  .refine(
    (items) =>
      items.nodes !== undefined ||
      items.groups !== undefined ||
      items.reroutes !== undefined ||
      items.links !== undefined ||
      items.subgraphs !== undefined,
  )

export const zClipboardItems: z.ZodType<
  ClipboardItems,
  z.input<typeof zClipboardItemsSchema>
> = zClipboardItemsSchema

export type ModelFile = z.infer<typeof zModelFile>
export type DeclaredModelFile = z.infer<typeof zDeclaredModelFile>
export type ComfyLinkObject = z.infer<typeof zComfyLinkObject>
export type ComfyNode = z.infer<typeof zComfyNode>
export type Reroute = z.infer<typeof zReroute>
export type WorkflowJSON04 = z.infer<typeof zComfyWorkflow>
export type ComfyWorkflowJSON = z.infer<
  typeof zComfyWorkflow | typeof zComfyWorkflow1
>

const zLegacyLoadableNode = z
  .object({
    id: zNodeId,
    type: z.string(),
  })
  .passthrough()

export const zLegacyLoadableWorkflow = z
  .object({
    version: z.number(),
    nodes: z.array(zLegacyLoadableNode),
    links: z.array(z.unknown()).optional(),
    last_node_id: zNodeId.optional(),
    last_link_id: z.number().optional(),
  })
  .passthrough()
export type LegacyLoadableWorkflow = z.infer<typeof zLegacyLoadableWorkflow>

const zWorkflowVersion = z.object({
  version: z.number(),
})

export async function validateComfyWorkflow(
  data: unknown,
  onError: (error: string) => void = console.warn,
): Promise<ComfyWorkflowJSON | null> {
  const versionResult = zWorkflowVersion.safeParse(data)

  let result: z.ZodSafeParseResult<ComfyWorkflowJSON>
  if (!versionResult.success) {
    const error = fromZodError(versionResult.error)
    onError(`Workflow does not contain a valid version.  Zod error:\n${error}`)
    return null
  } else if (versionResult.data.version === 1) {
    result = await zComfyWorkflow1.safeParseAsync(data)
  } else {
    result = await zComfyWorkflow.safeParseAsync(data)
  }
  if (result.success) return result.data

  const error = fromZodError(result.error)
  onError(`Invalid workflow against zod schema:\n${error}`)
  return null
}

const zWidgetInputValue = z.any()
const zLinkedInputSource = z.tuple([zNodeId, zSlotIndex])
const zNodeInputValue = z.union([zWidgetInputValue, zLinkedInputSource])

export const zNodePackMetadata = zProperties
  .pick({ cnr_id: true, aux_id: true, ver: true })
  .strip()

const zNodeData = z.object({
  inputs: z.record(zNodeInputName, zNodeInputValue),
  class_type: z.string(),
  _meta: zNodePackMetadata.extend({ title: z.string() }).optional(),
})

export const zComfyApiWorkflow = z.record(zNodeId, zNodeData)
export type ComfyApiWorkflow = z.infer<typeof zComfyApiWorkflow>
