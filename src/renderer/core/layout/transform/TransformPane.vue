<template>
  <div
    ref="transformPaneRef"
    data-testid="transform-pane"
    class="ph-no-capture pointer-events-none absolute inset-0 size-full will-change-auto"
  >
    <TooltipProvider
      :delay-duration="settingStore.get('LiteGraph.Node.TooltipDelay')"
      :skip-delay-duration="0"
    >
      <slot />
    </TooltipProvider>
  </div>
</template>

<script setup lang="ts">
import TooltipProvider from '@comfyorg/design-system/tooltip/TooltipProvider'
import { computed, useTemplateRef, watch } from 'vue'

import { onCanvasFrame } from '@/lib/litegraph/src/canvas/canvasFrame'
import type { LGraphCanvas } from '@/lib/litegraph/src/litegraph'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useCompositedTransform } from '@/renderer/core/layout/transform/useCompositedTransform'
import { useTransformSettling } from '@/renderer/core/layout/transform/useTransformSettling'
import { useTransformState } from '@/renderer/core/layout/transform/useTransformState'

interface TransformPaneProps {
  canvas?: LGraphCanvas
}

const props = defineProps<TransformPaneProps>()

const settingStore = useSettingStore()

const { transformStyle, syncWithCanvas } = useTransformState()

const canvasElement = computed(() => props.canvas?.canvas)
const { isTransforming: isInteracting } = useTransformSettling(canvasElement, {
  settleDelay: 256,
})

const transformPaneRef = useTemplateRef('transformPaneRef')

/**
 * Apply transform style and will-change class via direct DOM mutation
 * instead of reactive template bindings (:style / :class).
 *
 * These values change every animation frame during zoom or pan.
 * If they were bound in the template, Vue would diff the entire
 * TransformPane vnode—including all child node slots—on every frame,
 * causing expensive vdom patch work across the full node list.
 * Mutating the DOM directly limits the update to a single element.
 */

const { setTransform: setPaneTransform } =
  useCompositedTransform(transformPaneRef)

watch(
  [transformStyle, transformPaneRef],
  ([{ transform, transformOrigin }, el]) => {
    if (!el) return
    el.style.transformOrigin = transformOrigin
    setPaneTransform(transform)
    if (isInteracting.value) setTransformHint(el, true)
  },
)
watch(isInteracting, (interacting) => {
  const el = transformPaneRef.value
  if (el && !interacting) setTransformHint(el, false)
})

function setTransformHint(el: HTMLElement, moving: boolean) {
  el.classList.toggle('will-change-transform', moving)
  el.classList.toggle('will-change-auto', !moving)
}

watch(
  () => props.canvas,
  (canvas, _, onCleanup) => {
    if (!canvas) return
    syncWithCanvas(canvas)
    onCleanup(onCanvasFrame(canvas, 'present', () => syncWithCanvas(canvas)))
  },
  { immediate: true },
)
</script>
