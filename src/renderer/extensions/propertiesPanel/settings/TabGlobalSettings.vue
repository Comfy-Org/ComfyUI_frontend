<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'
import Slider from '@comfyorg/design-system/slider/Slider'
import AppSingleSelect from '@/components/common/AppSingleSelect.vue'
import NumberField from '@comfyorg/design-system/number-field/NumberField'
import NumberFieldInput from '@comfyorg/design-system/number-field/NumberFieldInput'
import { LiteGraph } from '@/lib/litegraph/src/litegraph'
import type { LinkRenderType } from '@comfyorg/graph-model/globalEnums'
import { LinkMarkerShape } from '@comfyorg/graph-model/globalEnums'
import { useSettingStore } from '@/platform/settings/settingStore'
import { WidgetInputBaseClass } from '@/renderer/extensions/vueNodes/widgets/components/layout'
import { useSettingsDialog } from '@/platform/settings/composables/useSettingsDialog'
import { cn } from '@comfyorg/tailwind-utils'

import PropertiesAccordionItem from '@comfyorg/design-system/accordion/PropertiesAccordionItem'
import FieldSwitch from '@comfyorg/design-system/field/FieldSwitch'
import LayoutField from '@comfyorg/design-system/field/LayoutField'

const { t } = useI18n()
const settingStore = useSettingStore()
const settingsDialog = useSettingsDialog()

// NODES settings
const showAdvancedParameters = computed({
  get: () => settingStore.get('Comfy.Node.AlwaysShowAdvancedWidgets'),
  set: (value) =>
    settingStore.setInBackground('Comfy.Node.AlwaysShowAdvancedWidgets', value),
})

const showToolbox = computed({
  get: () => settingStore.get('Comfy.Canvas.SelectionToolbox'),
  set: (value) =>
    settingStore.setInBackground('Comfy.Canvas.SelectionToolbox', value),
})

const nodes2Enabled = computed({
  get: () => settingStore.get('Comfy.VueNodes.Enabled'),
  set: (value) => settingStore.setInBackground('Comfy.VueNodes.Enabled', value),
})

// CANVAS settings
const gridSpacing = computed({
  get: () => settingStore.get('Comfy.SnapToGrid.GridSize'),
  set: (value) =>
    settingStore.setInBackground('Comfy.SnapToGrid.GridSize', value),
})

const snapToGrid = computed({
  get: () => settingStore.get('pysssss.SnapToGrid'),
  set: (value) => settingStore.setInBackground('pysssss.SnapToGrid', value),
})

// CONNECTION LINKS settings
const linkShape = computed({
  get: () => settingStore.get('Comfy.Graph.LinkMarkers'),
  set: (value) =>
    settingStore.setInBackground('Comfy.Graph.LinkMarkers', value),
})

const linkShapeOptions = computed(() => [
  { value: LinkMarkerShape.None, name: t('g.none') },
  { value: LinkMarkerShape.Circle, name: t('shape.circle') },
  { value: LinkMarkerShape.Arrow, name: t('shape.arrow') },
])

let theOldLinkRenderMode: LinkRenderType = LiteGraph.SPLINE_LINK
const showConnectedLinks = computed({
  get: () => settingStore.get('Comfy.LinkRenderMode') !== LiteGraph.HIDDEN_LINK,
  set: (value) => {
    let oldLinkRenderMode = settingStore.get('Comfy.LinkRenderMode')
    if (oldLinkRenderMode !== LiteGraph.HIDDEN_LINK) {
      theOldLinkRenderMode = oldLinkRenderMode
    }
    const newMode = value ? theOldLinkRenderMode : LiteGraph.HIDDEN_LINK
    settingStore.setInBackground('Comfy.LinkRenderMode', newMode)
  },
})

const GRID_SIZE_MIN = 1
const GRID_SIZE_MAX = 100
const GRID_SIZE_STEP = 1

function updateGridSpacingFromSlider(values?: number[]) {
  if (!values?.length) return
  gridSpacing.value = values[0]
}

function openFullSettings() {
  settingsDialog.show()
}
</script>

<template>
  <div class="flex flex-col border-t">
    <!-- NODES Section -->
    <PropertiesAccordionItem class="border-b">
      <template #label>
        {{ t('rightSidePanel.globalSettings.nodes') }}
      </template>
      <div class="space-y-4 px-4 py-3">
        <FieldSwitch
          v-model="showAdvancedParameters"
          :label="t('rightSidePanel.globalSettings.showAdvanced')"
          :tooltip="t('settings.Comfy_Node_AlwaysShowAdvancedWidgets.tooltip')"
        />
        <FieldSwitch
          v-model="showToolbox"
          :label="t('rightSidePanel.globalSettings.showToolbox')"
          :tooltip="t('settings.Comfy_Canvas_SelectionToolbox.tooltip')"
        />
        <FieldSwitch
          v-model="nodes2Enabled"
          :label="t('rightSidePanel.globalSettings.nodes2')"
          :tooltip="t('settings.Comfy_VueNodes_Enabled.tooltip')"
        />
      </div>
    </PropertiesAccordionItem>

    <!-- CANVAS Section -->
    <PropertiesAccordionItem class="border-b">
      <template #label>
        {{ t('rightSidePanel.globalSettings.canvas') }}
      </template>
      <div class="space-y-4 px-4 py-3">
        <LayoutField :label="t('rightSidePanel.globalSettings.gridSpacing')">
          <div
            :class="
              cn(WidgetInputBaseClass, 'flex h-7 items-center gap-2 pr-2 pl-3')
            "
          >
            <Slider
              :model-value="[gridSpacing]"
              class="grow text-xs"
              :min="GRID_SIZE_MIN"
              :max="GRID_SIZE_MAX"
              :step="GRID_SIZE_STEP"
              @update:model-value="updateGridSpacingFromSlider"
            />
            <NumberField
              v-model="gridSpacing"
              class="h-auto w-16 shrink-0 bg-transparent hover:bg-transparent"
              :min="GRID_SIZE_MIN"
              :max="GRID_SIZE_MAX"
              :step="GRID_SIZE_STEP"
              :format-options="{ maximumFractionDigits: 0 }"
            >
              <NumberFieldInput
                :aria-label="t('rightSidePanel.globalSettings.gridSpacing')"
                class="text-xs"
              />
            </NumberField>
          </div>
        </LayoutField>
        <FieldSwitch
          v-model="snapToGrid"
          :label="t('rightSidePanel.globalSettings.snapNodesToGrid')"
          :tooltip="t('settings.pysssss_SnapToGrid.tooltip')"
        />
      </div>
    </PropertiesAccordionItem>

    <!-- CONNECTION LINKS Section -->
    <PropertiesAccordionItem class="border-b">
      <template #label>
        {{ t('rightSidePanel.globalSettings.connectionLinks') }}
      </template>
      <div class="space-y-4 px-4 py-3">
        <LayoutField :label="t('rightSidePanel.globalSettings.linkShape')">
          <AppSingleSelect
            v-model="linkShape"
            :options="linkShapeOptions"
            :label="t('rightSidePanel.globalSettings.linkShape')"
            :class="cn(WidgetInputBaseClass, 'w-full text-xs')"
            size="md"
            data-capture-wheel="true"
          />
        </LayoutField>
        <FieldSwitch
          v-model="showConnectedLinks"
          :label="t('rightSidePanel.globalSettings.showConnectedLinks')"
          :tooltip="t('settings.Comfy_LinkRenderMode.tooltip')"
        />
      </div>
    </PropertiesAccordionItem>

    <!-- View all settings button -->
    <div class="flex items-center justify-center border-b p-4">
      <Button
        variant="muted-textonly"
        size="sm"
        class="text-sm"
        @click="openFullSettings"
      >
        {{ t('rightSidePanel.globalSettings.viewAllSettings') }}
        <i class="icon-[lucide--settings]" />
      </Button>
    </div>
  </div>
</template>
