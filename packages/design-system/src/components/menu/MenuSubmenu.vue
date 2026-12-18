<script setup lang="ts">
import { computed, toValue } from 'vue'

import MenuFilter from './MenuFilter.vue'
import MenuLabel from './MenuLabel.vue'
import MenuRadioGroup from './MenuRadioGroup.vue'
import MenuSub from './MenuSub.vue'
import MenuSubContent from './MenuSubContent.vue'
import MenuSubTrigger from './MenuSubTrigger.vue'
import type { MenuItemRadioGroup, MenuItemSubmenu } from './types'

const { item } = defineProps<{
  item: MenuItemSubmenu | MenuItemRadioGroup
}>()

const disabled = computed(
  () =>
    toValue(item.disabled) ||
    (item.items ?? item.radioGroup.options).length === 0
)
</script>

<template>
  <MenuSub>
    <MenuSubTrigger
      :aria-label="
        toValue(item.ariaLabel) ??
        ([toValue(item.label), item.detail].filter(Boolean).join(' ') ||
          undefined)
      "
      :disabled
      :class="toValue(item.class)"
    >
      <slot />
    </MenuSubTrigger>
    <MenuSubContent :side-offset="2" :align-offset="-5">
      <MenuLabel v-if="item.items && item.submenuLabel">{{
        item.submenuLabel
      }}</MenuLabel>
      <MenuFilter
        v-if="item.items && item.filter"
        v-slot="{ items }"
        :filter="item.filter"
        :items="item.items"
      >
        <slot name="content" :items />
      </MenuFilter>
      <slot v-else-if="item.items" name="content" :items="item.items" />
      <MenuRadioGroup
        v-else
        :model-value="toValue(item.radioGroup.value)"
        :options="item.radioGroup.options"
      />
    </MenuSubContent>
  </MenuSub>
</template>
