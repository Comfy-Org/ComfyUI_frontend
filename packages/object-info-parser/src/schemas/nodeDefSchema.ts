import { z } from 'zod'
import { fromZodError } from 'zod-validation-error'

const CONTROL_OPTIONS = [
  'fixed',
  'increment',
  'decrement',
  'randomize',
] as const
const RESULT_ITEM_TYPE = z.enum(['input', 'output', 'temp'])

const zComboOption = z.union([z.string(), z.number()])
const zRemoteWidgetConfig = z.object({
  route: z.string().url().or(z.string().startsWith('/')),
  refresh: z.number().gte(128).safe().or(z.number().lte(0).safe()).optional(),
  response_key: z.string().optional(),
  query_params: z.record(z.string(), z.string()).optional(),
  refresh_button: z.boolean().optional(),
  control_after_refresh: z.enum(['first', 'last']).optional(),
  timeout: z.number().gte(0).optional(),
  max_retries: z.number().gte(0).optional(),
})
const zMultiSelectOption = z.object({
  placeholder: z.string().optional(),
  chip: z.boolean().optional(),
})

export const zBaseInputOptions = z
  .object({
    default: z.any().optional(),
    defaultInput: z.boolean().optional(),
    display_name: z.string().optional(),
    forceInput: z.boolean().optional(),
    tooltip: z.string().optional(),
    socketless: z.boolean().optional(),
    hidden: z.boolean().optional(),
    advanced: z.boolean().optional(),
    widgetType: z.string().optional(),
    rawLink: z.boolean().optional(),
    lazy: z.boolean().optional(),
  })
  .passthrough()

const zNumericInputOptions = zBaseInputOptions.extend({
  min: z.number().optional(),
  max: z.number().optional(),
  step: z.number().optional(),
  default: z.union([z.number(), z.array(z.number())]).optional(),
  display: z.enum(['slider', 'number', 'knob', 'gradientslider']).optional(),
})

export const zIntInputOptions = zNumericInputOptions.extend({
  display: z
    .enum(['slider', 'number', 'knob', 'gradientslider', 'color'])
    .optional(),
  control_after_generate: z
    .union([z.boolean(), z.enum(CONTROL_OPTIONS)])
    .optional(),
})

export const zColorStop = z.object({
  offset: z.number(),
  color: z.tuple([z.number(), z.number(), z.number()]),
})

export const zFloatInputOptions = zNumericInputOptions.extend({
  round: z.union([z.number(), z.literal(false)]).optional(),
  gradient_stops: z.array(zColorStop).optional(),
})

export const zBooleanInputOptions = zBaseInputOptions.extend({
  label_on: z.string().optional(),
  label_off: z.string().optional(),
  default: z.boolean().optional(),
})

const multilineOnlyStringOptionShape = {
  defaultVal: z.string().optional(),
  placeholder: z.string().optional(),
}

export const zStringInputOptions = zBaseInputOptions.extend({
  default: z.string().optional(),
  multiline: z.boolean().optional(),
  dynamicPrompts: z.boolean().optional(),
  ...multilineOnlyStringOptionShape,
})

export const zComboInputOptions = zBaseInputOptions.extend({
  control_after_generate: z
    .union([z.boolean(), z.enum(CONTROL_OPTIONS)])
    .optional(),
  image_upload: z.boolean().optional(),
  image_folder: RESULT_ITEM_TYPE.optional(),
  allow_batch: z.boolean().optional(),
  video_upload: z.boolean().optional(),
  audio_upload: z.boolean().optional(),
  mesh_upload: z.boolean().optional(),
  upload_subfolder: z.string().optional(),
  animated_image_upload: z.boolean().optional(),
  options: z.array(zComboOption).optional(),
  remote: zRemoteWidgetConfig.optional(),
  multi_select: zMultiSelectOption.optional(),
})

function zInputSpecTuple<T extends z.ZodTypeAny, O extends z.ZodTypeAny>(
  type: T,
  options: O,
) {
  return z.union([z.tuple([type]), z.tuple([type, options.optional()])])
}

const zIntInputSpec = zInputSpecTuple(z.literal('INT'), zIntInputOptions)
const zFloatInputSpec = zInputSpecTuple(z.literal('FLOAT'), zFloatInputOptions)
const zBooleanInputSpec = zInputSpecTuple(
  z.literal('BOOLEAN'),
  zBooleanInputOptions,
)
const zStringInputSpec = zInputSpecTuple(
  z.literal('STRING'),
  zStringInputOptions,
)
const zLegacyComboInputSpec = zInputSpecTuple(
  z.array(zComboOption),
  zComboInputOptions,
)
const zComboInputSpecV2 = zInputSpecTuple(
  z.literal('COMBO'),
  zComboInputOptions,
)

export function isComboInputSpecV1(
  inputSpec: InputSpec,
): inputSpec is ComboInputSpec {
  return Array.isArray(inputSpec[0])
}

export function isIntInputSpec(
  inputSpec: InputSpec,
): inputSpec is IntInputSpec {
  return inputSpec[0] === 'INT'
}

export function isFloatInputSpec(
  inputSpec: InputSpec,
): inputSpec is FloatInputSpec {
  return inputSpec[0] === 'FLOAT'
}

export function isComboInputSpecV2(
  inputSpec: InputSpec,
): inputSpec is ComboInputSpecV2 {
  return inputSpec[0] === 'COMBO'
}

export function isComboInputSpec(
  inputSpec: InputSpec,
): inputSpec is ComboInputSpec | ComboInputSpecV2 {
  return isComboInputSpecV1(inputSpec) || isComboInputSpecV2(inputSpec)
}

export function isMediaUploadComboInput(inputSpec: InputSpec): boolean {
  const [inputName, inputOptions] = inputSpec
  if (!inputOptions) return false

  const isUploadInput =
    inputOptions['image_upload'] === true ||
    inputOptions['video_upload'] === true ||
    inputOptions['animated_image_upload'] === true

  return (
    isUploadInput && (isComboInputSpecV1(inputSpec) || inputName === 'COMBO')
  )
}

export function getInputSpecType(inputSpec: InputSpec): string {
  return isComboInputSpec(inputSpec) ? 'COMBO' : inputSpec[0]
}

export function getComboSpecComboOptions(
  inputSpec: ComboInputSpec | ComboInputSpecV2,
): (number | string)[] {
  return (
    (isComboInputSpecV2(inputSpec) ? inputSpec[1]?.options : inputSpec[0]) ?? []
  )
}

const excludedLiterals = new Set([
  'INT',
  'FLOAT',
  'BOOLEAN',
  'STRING',
  'COMBO',
  'COMFY_DYNAMICGROUP_V3',
])
const zCustomInputSpec = zInputSpecTuple(
  z.string().refine((value) => !excludedLiterals.has(value)),
  zBaseInputOptions,
)

const zWidgetInputSpec = z.union([
  zIntInputSpec,
  zFloatInputSpec,
  zBooleanInputSpec,
  zStringInputSpec,
  zLegacyComboInputSpec,
  zComboInputSpecV2,
])

const zDynamicGroupFields = z.record(
  z
    .string()
    .min(1)
    .refine(
      (name) => !name.includes('.'),
      'DynamicGroup field names must not contain dots',
    ),
  z
    .union([zWidgetInputSpec, zCustomInputSpec])
    .refine(
      (spec) => typeof spec[0] !== 'string' || !isDynamicControlType(spec[0]),
      'DynamicGroup fields must not contain dynamic inputs',
    )
    .refine(
      (spec) => !spec[1]?.forceInput,
      'DynamicGroup fields must not force input sockets',
    ),
)

export const zDynamicGroupInputSpec = z.tuple([
  z.literal('COMFY_DYNAMICGROUP_V3'),
  zBaseInputOptions
    .extend({
      template: z
        .object({
          required: zDynamicGroupFields.optional(),
          optional: zDynamicGroupFields.optional(),
        })
        .refine(
          (template) =>
            Object.keys({ ...template.required, ...template.optional }).length >
            0,
          'DynamicGroup template must contain a field',
        )
        .refine(
          (template) =>
            !Object.keys(template.required ?? {}).some((name) =>
              Object.hasOwn(template.optional ?? {}, name),
            ),
          'DynamicGroup field names must be unique',
        ),
      min: z.number().int().nonnegative().default(0),
      max: z.number().int().positive().max(20).default(20),
      group_name: z.string().optional(),
    })
    .refine(({ min, max }) => min <= max, {
      message: 'DynamicGroup min must not exceed max',
      path: ['min'],
    }),
])

const zInputSpec = z.union([
  zWidgetInputSpec,
  zDynamicGroupInputSpec,
  zCustomInputSpec,
])

export const zComfyInputsSpec = z.object({
  required: z.record(z.string(), zInputSpec).optional(),
  optional: z.record(z.string(), zInputSpec).optional(),
  hidden: z.record(z.string(), z.any()).optional(),
})

const zComfyNodeDataType = z.string()
const zComfyComboOutput = z.array(zComboOption)
export const zComfyOutputTypesSpec = z.array(
  z.union([zComfyNodeDataType, zComfyComboOutput]),
)

const zWidgetDependency = z.object({
  name: z.string(),
  type: z.string(),
})

export type WidgetDependency = z.infer<typeof zWidgetDependency>

const zPriceBadgeDepends = z.object({
  widgets: z.array(zWidgetDependency).optional().default([]),
  inputs: z.array(z.string()).optional().default([]),
  input_groups: z.array(z.string()).optional().default([]),
})

export const zPriceBadge = z.object({
  engine: z.literal('jsonata').optional().default('jsonata'),
  depends_on: zPriceBadgeDepends
    .optional()
    .default({ widgets: [], inputs: [], input_groups: [] }),
  expr: z.string(),
})

export type PriceBadge = z.infer<typeof zPriceBadge>

export const zComfyNodeDef = z.object({
  input: zComfyInputsSpec.optional(),
  output: zComfyOutputTypesSpec.optional(),
  output_is_list: z.array(z.boolean()).optional(),
  output_name: z.array(z.string()).optional(),
  output_tooltips: z.array(z.string()).optional(),
  output_matchtypes: z.array(z.string().optional()).optional(),
  name: z.string(),
  display_name: z.string(),
  description: z.string(),
  help: z.string().optional(),
  category: z.string(),
  main_category: z.string().optional(),
  output_node: z.boolean(),
  python_module: z.string(),
  deprecated: z.boolean().optional(),
  experimental: z.boolean().optional(),
  dev_only: z.boolean().optional(),
  api_node: z.boolean().optional(),
  input_order: z.record(z.string(), z.array(z.string())).optional(),
  search_aliases: z.array(z.string()).optional(),
  price_badge: zPriceBadge.optional(),
  essentials_category: z.string().optional(),
  isGlobal: z.boolean().optional(),
  fallbackWidgetsValuesNames: z.array(z.string()).optional(),
})

export const zAutogrowOptions = z.object({
  ...zBaseInputOptions.shape,
  template: z.object({
    input: zComfyInputsSpec,
    names: z.array(z.string()).optional(),
    max: z.number().optional(),
    min: z.number().optional(),
    prefix: z.string().optional(),
  }),
})

export const zDynamicComboOption = z.object({
  inputs: zComfyInputsSpec,
  key: z.string(),
})

const zDynamicComboBody = zBaseInputOptions.extend({
  options: z.array(zDynamicComboOption),
})

export const zDynamicComboInputSpec = z.tuple([
  z.literal('COMFY_DYNAMICCOMBO_V3'),
  zDynamicComboBody,
])

export const zDynamicComboSpecV2 = zBaseInputOptions.extend({
  type: z.literal('COMFY_DYNAMICCOMBO_V3'),
  options: z.array(z.unknown()),
})

export const zMatchTypeOptions = z.object({
  ...zBaseInputOptions.shape,
  type: z.literal('COMFY_MATCHTYPE_V3'),
  template: z.object({
    allowed_types: z.string(),
    template_id: z.string(),
  }),
})

export const DYNAMIC_CONTROL_TYPES = [
  'COMFY_DYNAMICGROUP_V3',
  'COMFY_AUTOGROW_V3',
  'COMFY_DYNAMICCOMBO_V3',
  'COMFY_MATCHTYPE_V3',
] as const

export type DynamicControlType = (typeof DYNAMIC_CONTROL_TYPES)[number]

export function isDynamicControlType(type: string): type is DynamicControlType {
  return (DYNAMIC_CONTROL_TYPES as readonly string[]).includes(type)
}

export type ComfyInputsSpec = z.infer<typeof zComfyInputsSpec>
export type ComfyOutputTypesSpec = z.infer<typeof zComfyOutputTypesSpec>
export type ComfyNodeDef = z.infer<typeof zComfyNodeDef>

export type ObjectInfoResponse = Record<string, ComfyNodeDef>
export type RemoteWidgetConfig = z.infer<typeof zRemoteWidgetConfig>

export type ComboInputOptions = z.infer<typeof zComboInputOptions>
export type NumericInputOptions = z.infer<typeof zNumericInputOptions>

export type IntInputSpec = z.infer<typeof zIntInputSpec>
export type FloatInputSpec = z.infer<typeof zFloatInputSpec>
export type ComboInputSpec = z.infer<typeof zLegacyComboInputSpec>
export type ComboInputSpecV2 = z.infer<typeof zComboInputSpecV2>
export type InputSpec = z.infer<typeof zInputSpec>

export function validateComfyNodeDef(
  data: unknown,
  onError: (error: string) => void = console.warn,
): ComfyNodeDef | null {
  const result = zComfyNodeDef.safeParse(data)
  if (!result.success) {
    const zodError = fromZodError(result.error)
    onError(
      `Invalid ComfyNodeDef: ${JSON.stringify(data)}\n${zodError.message}`,
    )
    return null
  }
  return result.data
}
