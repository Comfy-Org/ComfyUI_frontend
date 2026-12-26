import { appendNodeExecutionId } from '@comfyorg/graph-model/nodeIdentification'
import { widgetId } from '@comfyorg/graph-model/widgetId'
import { debounce } from 'es-toolkit/compat'
import { computed, effectScope, onScopeDispose, ref, toValue, watch } from 'vue'
import type { ComputedRef, EffectScope, MaybeRefOrGetter, Ref } from 'vue'

import { curveDataToFloatLUT } from '@/components/curve/curveUtils'
import {
  isWidgetInputConnected,
  widgetInputPreview,
} from '@/composables/widgetInputSource'
import { renderPreviewCanvas } from '@/core/graph/preview/previewImageUrls'
import type { LGraphNode } from '@/lib/litegraph/src/LGraphNode'
import type { Subgraph } from '@/lib/litegraph/src/subgraph/Subgraph'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import {
  clampResolution,
  DEBOUNCE_MS,
  DEFAULT_SIZE,
  GLSL_NODE_TYPE,
  normalizeDimension,
} from '@/renderer/glsl/glslPreviewUtils'
import type { GLSLRendererConfig } from '@/renderer/glsl/useGLSLRenderer'
import { useGLSLRenderer } from '@/renderer/glsl/useGLSLRenderer'
import type { GLSLShaderView } from '@/renderer/glsl/useGLSLUniforms'
import {
  getAutogrowLimits,
  useGLSLUniforms,
} from '@/renderer/glsl/useGLSLUniforms'
import { useNodeOutputStore } from '@/stores/nodeOutputStore'
import { useWidgetValueStore } from '@/stores/widgetValueStore'
import {
  createSharedObjectUrl,
  releaseSharedObjectUrl,
} from '@/utils/objectUrlUtil'

/**
 * Two-tier composable for GLSL live preview.
 *
 * Outer tier (always created): only 2 cheap computed refs to detect
 * whether the node is GLSL-related. For non-GLSL nodes this is the
 * only cost — no watchers, store subscriptions, or renderer.
 *
 * Inner tier (lazy): created via effectScope when the node is detected
 * as a GLSLShader or a subgraph containing one. Contains all the
 * expensive logic: store reads, watchers, debounce, WebGL renderer.
 */
export function useGLSLPreview(
  nodeMaybe: MaybeRefOrGetter<LGraphNode | null | undefined>,
) {
  const lastError = ref<string | null>(null)
  const hideExecutedOutput = ref(false)

  const nodeRef = computed(() => toValue(nodeMaybe) ?? null)

  const isGLSLNode = computed(() => nodeRef.value?.type === GLSL_NODE_TYPE)

  const isGLSLSubgraphNode = computed(() => {
    const node = nodeRef.value
    if (!node?.isSubgraphNode()) return false
    const subgraph = node.subgraph as Subgraph | undefined
    return subgraph?.nodes.some((n) => n.type === GLSL_NODE_TYPE) ?? false
  })

  const isGLSLRelated = computed(
    () => isGLSLNode.value || isGLSLSubgraphNode.value,
  )

  let innerScope: EffectScope | null = null
  let innerDispose: (() => void) | null = null
  const isActive = ref(false)

  watch(
    isGLSLRelated,
    (related) => {
      if (related && !innerScope) {
        innerScope = effectScope()
        innerDispose = innerScope.run(() =>
          createInnerPreview(
            nodeRef,
            isGLSLNode,
            isGLSLSubgraphNode,
            lastError,
            isActive,
            hideExecutedOutput,
          ),
        )!
      } else if (!related && innerScope) {
        innerDispose?.()
        innerScope.stop()
        innerScope = null
        innerDispose = null
        isActive.value = false
      }
    },
    { immediate: true },
  )

  onScopeDispose(() => {
    innerDispose?.()
    innerScope?.stop()
  })

  return {
    isActive: computed(() => isActive.value),
    hideExecutedOutput: computed(() => hideExecutedOutput.value),
    lastError,
    dispose() {
      innerDispose?.()
      innerScope?.stop()
      innerScope = null
      innerDispose = null
    },
  }
}

type InputImage = HTMLCanvasElement

function createInnerPreview(
  nodeRef: ComputedRef<LGraphNode | null>,
  isGLSLNode: ComputedRef<boolean>,
  isGLSLSubgraphNode: ComputedRef<boolean>,
  lastError: Ref<string | null>,
  isActiveOut: Ref<boolean>,
  hideExecutedOutput: Ref<boolean>,
): () => void {
  const widgetValueStore = useWidgetValueStore()
  const nodeOutputStore = useNodeOutputStore()
  const { nodeToNodeLocatorId } = useWorkflowStore()

  let renderer: ReturnType<typeof useGLSLRenderer> | null = null
  let rendererReady = false
  let renderRequestId = 0

  const initialInnerGLSLNode = (() => {
    const node = nodeRef.value
    if (!node?.isSubgraphNode()) return null
    const subgraph = node.subgraph as Subgraph | undefined
    const shaders =
      subgraph?.nodes.filter((n) => n.type === GLSL_NODE_TYPE) ?? []
    return shaders.length === 1 ? shaders[0] : null
  })()

  const innerLocatorId = initialInnerGLSLNode
    ? nodeToNodeLocatorId(initialInnerGLSLNode)
    : null
  const host = nodeRef.value
  const innerExecutionId =
    host && initialInnerGLSLNode
      ? appendNodeExecutionId(String(host.id), initialInnerGLSLNode.id)
      : null

  function getInnerGLSLNode(): LGraphNode | null {
    const inner = initialInnerGLSLNode
    if (!inner) return null
    const node = nodeRef.value
    if (!node?.isSubgraphNode()) return null
    return inner.graph === node.subgraph ? inner : null
  }

  const graphId = computed(() => nodeRef.value?.graph?.rootGraph.id)

  const nodeId = computed(() => {
    const id = nodeRef.value?.id
    return id == null ? undefined : id
  })

  const hasExecutionOutput = computed(() => {
    const node = nodeRef.value
    if (!node) return false

    const outputs = nodeOutputStore.nodeOutputs

    const locatorId = nodeToNodeLocatorId(node)
    if (outputs[locatorId]?.images?.length) return true

    if (innerLocatorId && getInnerGLSLNode()) {
      if (outputs[innerLocatorId]?.images?.length) return true
    }

    return false
  })

  const shouldRender = computed(
    () =>
      (isGLSLNode.value || isGLSLSubgraphNode.value) &&
      hasExecutionOutput.value,
  )

  watch(
    shouldRender,
    (v) => {
      isActiveOut.value = v
    },
    { immediate: true },
  )

  const shaderSource = computed(() => {
    const gId = graphId.value
    if (!gId) return undefined

    if (isGLSLNode.value) {
      const nId = nodeId.value
      if (nId == null) return undefined
      return widgetValueStore.getWidget(widgetId(gId, nId, 'fragment_shader'))
        ?.value as string | undefined
    }

    const inner = getInnerGLSLNode()
    if (inner) {
      return widgetValueStore.getWidget(
        widgetId(gId, inner.id, 'fragment_shader'),
      )?.value as string | undefined
    }

    return undefined
  })

  const rendererConfig = computed(() => {
    const inner = getInnerGLSLNode()
    if (inner) return getAutogrowLimits(inner)

    const node = nodeRef.value
    if (!node)
      return {
        maxInputs: 5,
        maxFloatUniforms: 20,
        maxIntUniforms: 20,
        maxBoolUniforms: 10,
        maxCurves: 4,
      }
    return getAutogrowLimits(node)
  })

  const shaderView = computed((): GLSLShaderView | null => {
    const node = nodeRef.value
    if (!node) return null
    const shader = isGLSLNode.value ? node : getInnerGLSLNode()
    return shader ? { node: shader, renderedNodeId: node.id } : null
  })

  const { floatValues, intValues, boolValues, curveValues } = useGLSLUniforms(
    shaderView,
    rendererConfig,
  )

  const inputImageSlots = computed(() => {
    const view = shaderView.value
    if (!view) return []
    return view.node.inputs.flatMap((input, slot) =>
      input.name.startsWith('images.image')
        ? [
            {
              linked: isWidgetInputConnected(
                view.node,
                slot,
                view.renderedNodeId,
              ),
              preview: widgetInputPreview(
                view.node,
                input.name,
                view.renderedNodeId,
              ),
            },
          ]
        : [],
    )
  })

  async function resolveInputImages(): Promise<{
    images: (InputImage | null)[]
    missingConnectedImage: boolean
  }> {
    const slots = inputImageSlots.value
    const images = await Promise.all(
      slots.map(
        async ({ preview }) => (await renderPreviewCanvas(preview)) ?? null,
      ),
    )
    return {
      images,
      missingConnectedImage: slots.some((slot, i) => slot.linked && !images[i]),
    }
  }

  const customResolution = computed((): [number, number] | null => {
    const gId = graphId.value
    if (!gId) return null

    const sizeModeNodeId = initialInnerGLSLNode
      ? getInnerGLSLNode()?.id
      : nodeId.value
    if (sizeModeNodeId == null) return null

    const sizeMode = widgetValueStore.getWidget(
      widgetId(gId, sizeModeNodeId, 'size_mode'),
    )
    if (sizeMode?.value !== 'custom') return null

    const widthWidget = widgetValueStore.getWidget(
      widgetId(gId, sizeModeNodeId, 'size_mode.width'),
    )
    const heightWidget = widgetValueStore.getWidget(
      widgetId(gId, sizeModeNodeId, 'size_mode.height'),
    )
    if (!widthWidget || !heightWidget) return null

    return clampResolution(
      normalizeDimension(widthWidget.value),
      normalizeDimension(heightWidget.value),
    )
  })

  function getResolution(images: InputImage[]): [number, number] {
    const custom = customResolution.value
    if (custom) return custom

    const img = images.at(0)
    if (img) {
      return clampResolution(
        img.width || DEFAULT_SIZE,
        img.height || DEFAULT_SIZE,
      )
    }

    return [DEFAULT_SIZE, DEFAULT_SIZE]
  }

  let disposed = false
  const isDisposed = (): boolean => disposed
  let lastRendererConfig: GLSLRendererConfig | null = null

  function revokePreview(): void {
    if (innerExecutionId) {
      nodeOutputStore.setInstanceLivePreview(innerExecutionId)
      return
    }
    const node = nodeRef.value
    if (node)
      nodeOutputStore.revokePreviewsByLocatorId(nodeToNodeLocatorId(node))
  }

  function ensureRenderer(): ReturnType<typeof useGLSLRenderer> {
    const config = rendererConfig.value
    if (renderer?.isContextLost()) {
      renderer.dispose()
      renderer = null
      rendererReady = false
    }
    if (renderer && lastRendererConfig) {
      const changed =
        config.maxInputs !== lastRendererConfig.maxInputs ||
        config.maxFloatUniforms !== lastRendererConfig.maxFloatUniforms ||
        config.maxIntUniforms !== lastRendererConfig.maxIntUniforms ||
        config.maxBoolUniforms !== lastRendererConfig.maxBoolUniforms ||
        config.maxCurves !== lastRendererConfig.maxCurves
      if (changed) {
        renderer.dispose()
        renderer = null
        rendererReady = false
      }
    }
    if (!renderer) {
      renderer = useGLSLRenderer(config)
      lastRendererConfig = { ...config }
    }
    return renderer
  }

  async function renderPreview(): Promise<void> {
    const requestId = ++renderRequestId
    const source = shaderSource.value
    if (!source || !shouldRender.value) return

    const { images, missingConnectedImage } = await resolveInputImages()
    if (requestId !== renderRequestId || disposed) return

    const resolved = images.filter((img): img is InputImage => img != null)
    if (missingConnectedImage) {
      revokePreview()
      if (isGLSLNode.value) hideExecutedOutput.value = false
      return
    }

    const r = ensureRenderer()

    try {
      const [w, h] = getResolution(resolved)

      if (!rendererReady) {
        if (!r.init(w, h)) {
          lastError.value = 'WebGL2 not available'
          return
        }
        rendererReady = true
      }

      const result = r.compileFragment(source)
      if (!result.success) {
        lastError.value = result.log
        console.warn('[GLSL] shader compilation failed:', result.log)
        return
      }
      lastError.value = null

      r.setResolution(w, h)

      for (let i = 0; i < images.length; i++) {
        const img = images[i]
        if (img) r.bindInputImage(i, img)
        else r.clearInputImage(i)
      }

      for (let i = 0; i < floatValues.value.length; i++) {
        r.setFloatUniform(i, floatValues.value[i])
      }
      for (let i = 0; i < intValues.value.length; i++) {
        r.setIntUniform(i, intValues.value[i])
      }
      for (let i = 0; i < boolValues.value.length; i++) {
        r.setBoolUniform(i, boolValues.value[i])
      }
      const curves = curveValues.value
      for (let i = 0; i < curves.length; i++) {
        r.bindCurveTexture(i, curveDataToFloatLUT(curves[i]))
      }

      r.render()

      const blob = await r.toBlob()
      if (requestId !== renderRequestId || isDisposed()) return
      const blobUrl = createSharedObjectUrl(blob)
      try {
        if (innerExecutionId) {
          if (getInnerGLSLNode())
            nodeOutputStore.setInstanceLivePreview(innerExecutionId, blobUrl)
        } else {
          const nId = nodeId.value
          if (nId != null) {
            nodeOutputStore.setNodePreviewsByNodeId(nId, [blobUrl])
          }
        }
      } finally {
        releaseSharedObjectUrl(blobUrl)
      }
      if (isGLSLNode.value) hideExecutedOutput.value = true
    } catch (error) {
      if (requestId !== renderRequestId) return
      lastError.value =
        error instanceof Error ? error.message : 'Failed to render preview'
    }
  }

  const debouncedRender = debounce((): void => {
    void renderPreview()
  }, DEBOUNCE_MS)

  watch(
    shouldRender,
    (active) => {
      if (isGLSLNode.value) hideExecutedOutput.value = active
      if (active) debouncedRender()
    },
    { immediate: true },
  )

  watch(
    () =>
      [
        floatValues.value,
        intValues.value,
        boolValues.value,
        curveValues.value,
        customResolution.value,
        inputImageSlots.value,
      ] as const,
    () => {
      if (shouldRender.value) debouncedRender()
    },
    { deep: true },
  )

  watch(shaderSource, () => {
    if (shouldRender.value) debouncedRender()
  })

  return () => {
    disposed = true
    hideExecutedOutput.value = false
    debouncedRender.cancel()
    renderer?.dispose()
    renderer = null

    revokePreview()
  }
}
