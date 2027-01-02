import type { CurveData } from '@comfyorg/graph-model/curve'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { hexToInt } from '@comfyorg/shared-frontend-utils/colorUtil'
import { computed } from 'vue'
import type { ComputedRef } from 'vue'

import { isCurveData } from '@/components/curve/curveUtils'
import { widgetInputValue } from '@/composables/widgetInputSource'
import type { LGraphNode } from '@/lib/litegraph/src/LGraphNode'
import type { GLSLRendererConfig } from '@/renderer/glsl/useGLSLRenderer'

interface AutogrowGroup {
  max: number
  min: number
  prefix?: string
}

export function getAutogrowLimits(node: LGraphNode): GLSLRendererConfig {
  const defaults: GLSLRendererConfig = {
    maxInputs: 5,
    maxFloatUniforms: 20,
    maxIntUniforms: 20,
    maxBoolUniforms: 10,
    maxCurves: 4,
  }

  if (!('comfyDynamic' in node)) return defaults

  const dynamic: unknown = node.comfyDynamic
  if (
    typeof dynamic !== 'object' ||
    dynamic === null ||
    !('autogrow' in dynamic)
  )
    return defaults

  const groups = dynamic.autogrow as
    | Record<string, AutogrowGroup | undefined>
    | undefined
  if (!groups) return defaults

  const images = groups['images']
  const floats = groups['floats']
  const ints = groups['ints']
  const bools = groups['bools']
  const curves = groups['curves']

  return {
    maxInputs: images?.max ?? defaults.maxInputs,
    maxFloatUniforms: floats?.max ?? defaults.maxFloatUniforms,
    maxIntUniforms: ints?.max ?? defaults.maxIntUniforms,
    maxBoolUniforms: bools?.max ?? defaults.maxBoolUniforms,
    maxCurves: curves?.max ?? defaults.maxCurves,
  }
}

export function toNumber(v: unknown): number {
  if (typeof v === 'string' && v.startsWith('#')) return hexToInt(v)
  return Number(v) || 0
}

/** The GLSLShader node whose uniforms a preview reads, and the node rendered on the canvas for it. */
export interface GLSLShaderView {
  readonly node: LGraphNode
  readonly renderedNodeId: NodeId
}

export function useGLSLUniforms(
  shader: ComputedRef<GLSLShaderView | null>,
  rendererConfig: ComputedRef<GLSLRendererConfig>,
) {
  function collectValues<T>(
    group: string,
    uniformPrefix: string,
    maxCount: number,
    coerce: (value: unknown) => T | undefined,
  ): T[] {
    const view = shader.value
    if (!view) return []
    const values: T[] = []
    for (let i = 0; i < maxCount; i++) {
      const name = `${group}.${uniformPrefix}${i}`
      if (view.node.findInputSlot(name) < 0) break
      const value = coerce(
        widgetInputValue(view.node, name, view.renderedNodeId),
      )
      if (value === undefined) break
      values.push(value)
    }
    return values
  }

  const floatValues = computed(() =>
    collectValues(
      'floats',
      'u_float',
      rendererConfig.value.maxFloatUniforms,
      toNumber,
    ),
  )

  const intValues = computed(() =>
    collectValues(
      'ints',
      'u_int',
      rendererConfig.value.maxIntUniforms,
      toNumber,
    ),
  )

  const boolValues = computed(() =>
    collectValues(
      'bools',
      'u_bool',
      rendererConfig.value.maxBoolUniforms,
      Boolean,
    ),
  )

  const curveValues = computed(() =>
    collectValues(
      'curves',
      'u_curve',
      rendererConfig.value.maxCurves,
      (value): CurveData | undefined =>
        isCurveData(value) ? value : undefined,
    ),
  )

  return {
    floatValues,
    intValues,
    boolValues,
    curveValues,
  }
}
