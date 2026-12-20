import type { ZodError, z } from 'zod'

import { transformInputSpecV1ToV2 } from '#/migration'
import type {
  InputSpec as InputSpecV2,
  OutputSpec as OutputSpecV2,
} from '#/schemas/nodeDefSchemaV2'
import type {
  ComfyInputsSpec,
  DynamicControlType,
} from '#/schemas/nodeDefSchema'
import {
  isDynamicControlType,
  zAutogrowOptions,
  zDynamicComboOption,
  zDynamicComboSpecV2,
  zDynamicGroupInputSpec,
  zMatchTypeOptions,
} from '#/schemas/nodeDefSchema'

interface DynamicControl {
  nestedInputs: (spec: InputSpecV2) => ComfyInputsSpec[]
  ownTypes: (spec: InputSpecV2) => string[]
}

const none = () => []

export type InputSpecDiagnosticSink = (
  spec: InputSpecV2,
  error: ZodError,
  optionIndex?: number,
) => void

function splitSlotTypes(type: unknown): string[] {
  if (typeof type !== 'string') return []

  return type
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
}

export function createInputSpecInterpreter(
  warnSpecDrift: InputSpecDiagnosticSink,
  { skipValidation = () => false }: { skipValidation?: () => boolean } = {},
) {
  function parseSpec<T>(
    schema: z.ZodType<T>,
    spec: InputSpecV2,
    option?: { option: unknown; index: number },
  ): T[] {
    const value = option ? option.option : spec
    if (skipValidation()) return [value as T]

    const parsed = schema.safeParse(value)
    if (parsed.success) return [parsed.data]
    warnSpecDrift(spec, parsed.error, option?.index)
    return []
  }

  const parsedOptionCache = new WeakMap<
    object,
    ReturnType<typeof zDynamicComboOption.safeParse>
  >()

  function parseDynamicComboOptions(
    spec: InputSpecV2,
  ): { key: string; inputs: ComfyInputsSpec }[] {
    return parseSpec(zDynamicComboSpecV2, spec).flatMap(({ options }) =>
      options.flatMap((option, index) => {
        if (skipValidation())
          return [option as { key: string; inputs: ComfyInputsSpec }]

        const cached =
          typeof option === 'object' && option !== null
            ? parsedOptionCache.get(option)
            : undefined
        const parsedOption = cached ?? zDynamicComboOption.safeParse(option)
        if (!cached && typeof option === 'object' && option !== null)
          parsedOptionCache.set(option, parsedOption)
        if (!parsedOption.success) {
          warnSpecDrift(spec, parsedOption.error, index)
          return []
        }
        return [parsedOption.data]
      }),
    )
  }

  const dynamicControls = {
    COMFY_DYNAMICGROUP_V3: {
      nestedInputs: (spec) =>
        parseSpec(zDynamicGroupInputSpec.def.items[1], spec).map(
          ({ template }) => template,
        ),
      ownTypes: none,
    },
    COMFY_AUTOGROW_V3: {
      nestedInputs: (spec) =>
        parseSpec(zAutogrowOptions, spec).map(({ template }) => template.input),
      ownTypes: none,
    },
    COMFY_DYNAMICCOMBO_V3: {
      nestedInputs: (spec) =>
        parseDynamicComboOptions(spec).map(({ inputs }) => inputs),
      ownTypes: none,
    },
    COMFY_MATCHTYPE_V3: {
      nestedInputs: none,
      ownTypes: (spec) =>
        parseSpec(zMatchTypeOptions, spec).flatMap(({ template }) =>
          splitSlotTypes(template.allowed_types),
        ),
    },
  } satisfies Record<DynamicControlType, DynamicControl>

  function dynamicControlFor(spec: InputSpecV2): DynamicControl | undefined {
    return isDynamicControlType(spec.type)
      ? dynamicControls[spec.type]
      : undefined
  }

  function* walkNestedInputSpecs(spec: InputSpecV2): Generator<InputSpecV2> {
    const control = dynamicControlFor(spec)
    if (!control) return

    for (const inputs of control.nestedInputs(spec)) {
      for (const child of toInputSpecsV2(inputs)) {
        yield child
        yield* walkNestedInputSpecs(child)
      }
    }
  }

  function* toInputSpecsV2(inputs: ComfyInputsSpec): Generator<InputSpecV2> {
    const groups = [
      { specs: inputs.required, isOptional: false },
      { specs: inputs.optional, isOptional: true },
    ]
    for (const { specs, isOptional } of groups) {
      for (const [name, specV1] of Object.entries(specs ?? {})) {
        yield transformInputSpecV1ToV2(specV1, { name, isOptional })
      }
    }
  }

  function inputSpecTree(spec: InputSpecV2): InputSpecV2[] {
    return [spec, ...walkNestedInputSpecs(spec)]
  }

  function ownSlotTypes(spec: InputSpecV2): string[] {
    const control = dynamicControlFor(spec)
    return control ? control.ownTypes(spec) : splitSlotTypes(spec.type)
  }

  function dynamicComboOptionKeys(spec: InputSpecV2): string[] {
    if (spec.type !== 'COMFY_DYNAMICCOMBO_V3') return []

    return parseDynamicComboOptions(spec).map(({ key }) => key)
  }

  function dynamicComboOptionTypes(
    spec: InputSpecV2,
  ): { key: string; types: string[] }[] {
    if (spec.type !== 'COMFY_DYNAMICCOMBO_V3') return []

    return parseDynamicComboOptions(spec).map(({ key, inputs }) => ({
      key,
      types: [...toInputSpecsV2(inputs)]
        .flatMap(inputSpecTree)
        .flatMap(ownSlotTypes),
    }))
  }

  function matchTypeTemplate(
    spec: InputSpecV2,
  ): { templateId: string; allowedTypes: string[] } | undefined {
    if (spec.type !== 'COMFY_MATCHTYPE_V3') return undefined

    return parseSpec(zMatchTypeOptions, spec)
      .map(({ template }) => ({
        templateId: template.template_id,
        allowedTypes: splitSlotTypes(template.allowed_types),
      }))
      .at(0)
  }

  /** Top-level and nested input specs, deduped by name with the first occurrence kept. */
  function flattenInputSpecs(
    inputs: Record<string, InputSpecV2>,
  ): InputSpecV2[] {
    const seenNames = new Set<string>()
    return Object.values(inputs)
      .flatMap(inputSpecTree)
      .filter(({ name }) => {
        if (seenNames.has(name)) return false
        seenNames.add(name)
        return true
      })
  }

  /** Every slot type an input could expose across all DynamicCombo options; for search only. */
  function collectSearchableInputTypes(input: InputSpecV2): string[] {
    return inputSpecTree(input).flatMap(ownSlotTypes)
  }

  /** Every slot type an output could produce, resolving MatchType outputs to their template's allowed types. */
  function collectSearchableOutputTypes(
    outputs: OutputSpecV2[],
    inputs: Record<string, InputSpecV2>,
    outputMatchTypes: (string | undefined)[] | undefined,
  ): string[] {
    if (!outputs.some((output) => output.type === 'COMFY_MATCHTYPE_V3')) {
      return outputs.flatMap((output) => splitSlotTypes(output.type))
    }

    const allowedTypesByTemplate = new Map<string, string[]>()
    for (const spec of Object.values(inputs).flatMap(inputSpecTree)) {
      const template = matchTypeTemplate(spec)
      if (!template) continue

      const seen = allowedTypesByTemplate.get(template.templateId) ?? []
      allowedTypesByTemplate.set(template.templateId, [
        ...new Set([...seen, ...template.allowedTypes]),
      ])
    }

    return outputs.flatMap((output) => {
      if (output.type !== 'COMFY_MATCHTYPE_V3')
        return splitSlotTypes(output.type)

      const templateId = outputMatchTypes?.[output.index]
      return templateId ? (allowedTypesByTemplate.get(templateId) ?? []) : []
    })
  }

  return {
    splitSlotTypes,
    inputSpecTree,
    ownSlotTypes,
    dynamicComboOptionKeys,
    dynamicComboOptionTypes,
    matchTypeTemplate,
    flattenInputSpecs,
    collectSearchableInputTypes,
    collectSearchableOutputTypes,
  }
}
