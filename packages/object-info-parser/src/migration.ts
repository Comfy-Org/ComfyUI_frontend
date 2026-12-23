import type {
  ComfyNodeDef as ComfyNodeDefV1,
  InputSpec as InputSpecV1,
} from '#/schemas/nodeDefSchema'
import {
  getComboSpecComboOptions,
  isComboInputSpec,
  isComboInputSpecV1,
} from '#/schemas/nodeDefSchema'
import type {
  ComfyNodeDef as ComfyNodeDefV2,
  InputSpec as InputSpecV2,
  OutputSpec as OutputSpecV2,
} from '#/schemas/nodeDefSchemaV2'

export function transformNodeDefV1ToV2(
  nodeDefV1: ComfyNodeDefV1,
): ComfyNodeDefV2 {
  const inputs: Record<string, InputSpecV2> = {}

  if (nodeDefV1.input?.required) {
    Object.entries(nodeDefV1.input.required).forEach(([name, inputSpecV1]) => {
      inputs[name] = transformInputSpecV1ToV2(inputSpecV1, {
        name,
        isOptional: false,
      })
    })
  }

  if (nodeDefV1.input?.optional) {
    Object.entries(nodeDefV1.input.optional).forEach(([name, inputSpecV1]) => {
      inputs[name] = transformInputSpecV1ToV2(inputSpecV1, {
        name,
        isOptional: true,
      })
    })
  }

  const outputs: OutputSpecV2[] = []

  if (nodeDefV1.output) {
    if (Array.isArray(nodeDefV1.output)) {
      nodeDefV1.output.forEach((outputType, index) => {
        const outputSpec: OutputSpecV2 = {
          index,
          name: nodeDefV1.output_name?.[index] || `output_${index}`,
          type: Array.isArray(outputType) ? 'COMBO' : outputType,
          is_list: nodeDefV1.output_is_list?.[index] || false,
          tooltip: nodeDefV1.output_tooltips?.[index],
        }

        if (Array.isArray(outputType)) {
          outputSpec.options = outputType
        }

        outputs.push(outputSpec)
      })
    } else {
      console.warn('nodeDefV1.output is not an array:', nodeDefV1.output)
    }
  }

  return {
    inputs,
    outputs,
    hidden: nodeDefV1.input?.hidden,
    name: nodeDefV1.name,
    display_name: nodeDefV1.display_name,
    description: nodeDefV1.description,
    category: nodeDefV1.category,
    output_node: nodeDefV1.output_node,
    python_module: nodeDefV1.python_module,
    deprecated: nodeDefV1.deprecated,
    experimental: nodeDefV1.experimental,
  }
}

export function transformInputSpecV1ToV2(
  inputSpecV1: InputSpecV1,
  kwargs: {
    name: string
    isOptional?: boolean
  },
): InputSpecV2 {
  const { name, isOptional = false } = kwargs

  const options = inputSpecV1[1] || {}

  const baseProps = {
    name,
    isOptional,
    ...options,
  }

  if (isComboInputSpec(inputSpecV1)) {
    return {
      type: 'COMBO',
      ...baseProps,
      options: isComboInputSpecV1(inputSpecV1)
        ? inputSpecV1[0]
        : getComboSpecComboOptions(inputSpecV1),
    }
  } else if (inputSpecV1[0] === 'CHART') {
    const { type, ...chartOptions } = options
    const chartType =
      type === 'bar' || type === 'line'
        ? type
        : options.chartType === 'bar' || options.chartType === 'line'
          ? options.chartType
          : undefined
    return {
      type: 'CHART',
      name,
      isOptional,
      ...chartOptions,
      chartType,
    }
  } else if (
    inputSpecV1[0] === 'COMFY_DYNAMICCOMBO_V3' &&
    inputSpecV1[1] === undefined
  ) {
    return {
      type: 'COMFY_DYNAMICCOMBO_V3',
      ...baseProps,
      options: [],
    }
  } else if (typeof inputSpecV1[0] === 'string') {
    return {
      type: inputSpecV1[0],
      ...baseProps,
    }
  }

  return {
    type: 'UNKNOWN',
    ...baseProps,
  }
}

export function transformInputSpecV2ToV1(
  inputSpecV2: InputSpecV2,
): InputSpecV1 {
  return [inputSpecV2.type, inputSpecV2]
}
