<script setup lang="ts">
import { isEqual } from 'es-toolkit'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'
import Menu from '@comfyorg/design-system/menu/Menu'
import type { MenuItem } from '@comfyorg/design-system/lib/menu/types'
import { inputForWidget } from '@/core/graph/subgraph/promotedInputWidget'
import { promoteWidget } from '@/core/graph/subgraph/promotionUtils'
import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import type { SubgraphNode } from '@/lib/litegraph/src/subgraph/SubgraphNode'
import type { IBaseWidget } from '@comfyorg/graph-model/widgets'
import { useTelemetry } from '@comfyorg/telemetry'
import { useNodeDefStore } from '@/stores/nodeDefStore'
import { useWidgetValueStore } from '@/stores/widgetValueStore'
import { useFavoritedWidgetsStore } from '@/renderer/extensions/propertiesPanel/favoritedWidgetsStore'
import {
  canHideHostInput,
  hideHostInput,
  showHostInput
} from '@/renderer/extensions/propertiesPanel/subgraph/userHiddenInputs'
import { getWidgetDefaultValue, promptWidgetLabel } from '@/utils/widgetUtil'
import type { WidgetValue } from '@/utils/widgetUtil'

const { widget, node, host } = defineProps<{
  widget: IBaseWidget
  node: LGraphNode
  host?: SubgraphNode
}>()

const emit = defineEmits<{
  resetToDefault: [value: WidgetValue]
}>()

const label = defineModel<string>('label', { required: true })

const favoritedWidgetsStore = useFavoritedWidgetsStore()
const nodeDefStore = useNodeDefStore()
const { t } = useI18n()

const hostInput = computed(() => {
  if (host == null || node !== host) return undefined
  const input = inputForWidget(host, widget)
  return input?.widgetId != null ? input : undefined
})
const isHiddenHostInput = computed(() => {
  const input = hostInput.value
  return host != null && input != null && host.isInputHidden(input.name)
})
const canShowInput = computed(
  () => (host != null && node !== host) || isHiddenHostInput.value
)
const canHideInput = computed(() => {
  const input = hostInput.value
  return host != null && input != null && canHideHostInput(host, input)
})
const isFavorited = computed(() =>
  favoritedWidgetsStore.isFavorited(node, widget.name)
)

const inputSpec = computed(() =>
  nodeDefStore.getInputSpecForWidget(node, widget.name)
)

const defaultValue = computed(() => getWidgetDefaultValue(inputSpec.value))

const hasDefault = computed(() => defaultValue.value !== undefined)

const currentValue = computed(() => {
  if (!widget.widgetId) return widget.value
  const state = useWidgetValueStore().getWidget(widget.widgetId)
  return state ? state.value : widget.value
})

const isCurrentValueDefault = computed(() => {
  if (!hasDefault.value) return true
  return isEqual(currentValue.value, defaultValue.value)
})

async function handleRename() {
  const newLabel = await promptWidgetLabel(widget, t)
  if (newLabel !== null) label.value = newLabel
}

function handleShowInput() {
  if (!host) return
  if (hostInput.value) {
    showHostInput(host, hostInput.value.name)
    return
  }
  promoteWidget(node, widget, [host])
}

function handleHideInput() {
  if (!host || !hostInput.value) return
  hideHostInput(host, hostInput.value.name)
}

function handleToggleFavorite() {
  useTelemetry()?.trackWidgetFavoriteToggled({
    node_type: node.type,
    widget_name: widget.name,
    widget_type: widget.type,
    is_favorited: !isFavorited.value,
    source: 'right_side_panel'
  })
  favoritedWidgetsStore.toggleFavorite(node, widget.name)
}

function handleResetToDefault() {
  if (!hasDefault.value) return
  emit('resetToDefault', defaultValue.value)
}

const menuItems = computed<MenuItem[]>(() => [
  {
    label: () => t('g.rename'),
    icon: 'icon-[lucide--edit]',
    command: handleRename
  },
  {
    label: () =>
      t(
        isHiddenHostInput.value
          ? 'rightSidePanel.showInput'
          : 'rightSidePanel.exposeInput'
      ),
    icon: 'icon-[lucide--eye]',
    visible: () => canShowInput.value,
    command: handleShowInput
  },
  {
    label: () =>
      t(
        isFavorited.value
          ? 'rightSidePanel.removeFavorite'
          : 'rightSidePanel.addFavorite'
      ),
    icon: 'icon-[lucide--star]',
    command: handleToggleFavorite
  },
  {
    label: () => t('rightSidePanel.resetToDefault'),
    icon: 'icon-[lucide--rotate-ccw]',
    visible: () => hasDefault.value,
    disabled: () => isCurrentValueDefault.value,
    command: handleResetToDefault
  }
])
</script>

<template>
  <Button
    v-if="canHideInput"
    size="icon"
    variant="muted-textonly"
    data-testid="widget-actions-hide-input-button"
    icon="icon-[lucide--eye-off]"
    :aria-label="t('rightSidePanel.hideInput')"
    :title="t('rightSidePanel.hideInput')"
    @click="handleHideInput"
  />
  <Menu :items="menuItems" align="end">
    <template #trigger>
      <Button
        size="icon"
        variant="muted-textonly"
        data-testid="widget-actions-menu-button"
        icon="icon-[lucide--more-vertical]"
        :aria-label="t('g.more')"
      />
    </template>
  </Menu>
</template>
