<template>
  <div
    class="flex min-h-8 items-center gap-2 max-sm:flex-col max-sm:items-stretch max-sm:gap-2"
  >
    <div class="flex min-w-0 grow items-center gap-1">
      <span
        :id="`${props.id}-label`"
        class="min-w-0 text-sm wrap-anywhere text-muted-foreground"
        :class="props.labelClass"
      >
        <slot name="name-prefix" />
        {{ props.item.name }}
        <slot name="name-suffix" />
      </span>
      <Tooltip v-if="props.item.tooltip" open-on-click>
        <TooltipTrigger as-child>
          <button
            type="button"
            class="inline-flex size-11 shrink-0 items-center justify-center rounded-sm align-middle text-muted-foreground hover:text-foreground focus-visible:outline-1 focus-visible:outline-ring sm:size-6"
            :aria-label="props.item.tooltip"
          >
            <i class="icon-[lucide--info]" />
          </button>
        </TooltipTrigger>
        <TooltipContent>{{ props.item.tooltip }}</TooltipContent>
      </Tooltip>
    </div>
    <div class="flex min-w-0 justify-end max-sm:w-full max-sm:justify-end">
      <component
        :is="markRaw(getFormComponent(props.item))"
        :id="props.id"
        v-model:model-value="formValue"
        :aria-labelledby="`${props.id}-label`"
        v-bind="getFormAttrs(props.item)"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import CustomFormValue from '@comfyorg/design-system/common/CustomFormValue'
import Input from '@comfyorg/design-system/input/Input'
import Switch from '@comfyorg/design-system/switch/Switch'
import Tooltip from '@comfyorg/design-system/tooltip/Tooltip'
import TooltipContent from '@comfyorg/design-system/tooltip/TooltipContent'
import TooltipTrigger from '@comfyorg/design-system/tooltip/TooltipTrigger'
import type { FormItem } from '@comfyorg/settings-core/types'
import { markRaw } from 'vue'
import type { Component } from 'vue'

import AppSingleSelect from '@/components/common/AppSingleSelect.vue'
import BackgroundImageUpload from '@/components/common/BackgroundImageUpload.vue'
import FormColorPicker from '@/components/common/FormColorPicker.vue'
import FormImageUpload from '@/components/common/FormImageUpload.vue'
import FormNumberField from '@/components/common/FormNumberField.vue'
import FormRadioGroup from '@/components/common/FormRadioGroup.vue'
import InputKnob from '@/components/common/InputKnob.vue'
import InputSlider from '@/components/common/InputSlider.vue'
import UrlInput from '@/components/common/UrlInput.vue'

const formValue = defineModel<unknown>('formValue')
const props = defineProps<{
  item: FormItem
  id?: string
  labelClass?: string | Record<string, boolean>
}>()

function getFormAttrs(item: FormItem) {
  const attrs = { ...item.attrs }
  const inputType = item.type
  if (typeof inputType === 'function') {
    attrs['renderFunction'] = () =>
      inputType(
        props.item.name,
        (v: unknown) => (formValue.value = v),
        formValue.value,
        item.attrs,
      )
  }
  switch (item.type) {
    case 'combo':
    case 'radio': {
      const options =
        typeof item.options === 'function'
          ? item.options(formValue.value)
          : item.options
      attrs['options'] =
        item.type === 'combo'
          ? options?.map((option) =>
              typeof option === 'string'
                ? { name: option, value: option }
                : { name: option.text, value: option.value ?? option.text },
            )
          : options
      attrs['class'] = 'w-44 max-sm:w-full'
      break
    }
    case 'text':
      attrs['class'] = 'w-44 max-sm:w-full'
      break
  }
  return attrs
}

function getFormComponent(item: FormItem): Component {
  if (typeof item.type === 'function') {
    return CustomFormValue
  }
  switch (item.type) {
    case 'boolean':
      return Switch
    case 'number':
      return FormNumberField
    case 'slider':
      return InputSlider
    case 'knob':
      return InputKnob
    case 'combo':
      return AppSingleSelect
    case 'radio':
      return FormRadioGroup
    case 'image':
      return FormImageUpload
    case 'color':
      return FormColorPicker
    case 'url':
      return UrlInput
    case 'backgroundImage':
      return BackgroundImageUpload
    default:
      return Input
  }
}
</script>
