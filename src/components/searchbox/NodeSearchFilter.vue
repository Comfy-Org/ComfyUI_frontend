<template>
  <div class="flex flex-col gap-2">
    <ToggleGroup
      v-model="selectedFilterName"
      type="single"
      :allow-empty="false"
    >
      <ToggleGroupItem
        v-for="filter in filters"
        :key="filter.name"
        :value="filter.name"
      >
        {{ filter.name }}
      </ToggleGroupItem>
    </ToggleGroup>
    <AppSingleSelect
      v-model="selectedFilterValue"
      :options="filterValues"
      searchable
    />
  </div>
  <div class="flex flex-col items-end pt-4">
    <Button type="button" @click="submit">{{ $t('g.add') }}</Button>
  </div>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import ToggleGroup from '@comfyorg/design-system/toggle-group/ToggleGroup'
import ToggleGroupItem from '@comfyorg/design-system/toggle-group/ToggleGroupItem'
import { computed, ref, watch } from 'vue'

import AppSingleSelect from '@/components/common/AppSingleSelect.vue'
import type { ComfyNodeDefImpl } from '@/core/graph/nodeDef/ComfyNodeDefImpl'
import type {
  OptionFilter,
  OptionFilterWithValue,
} from '@/platform/searchRanking/rankedSearch'
import { useNodeDefStore } from '@/stores/nodeDefStore'

const nodeDefStore = useNodeDefStore()
const filters = computed(() => nodeDefStore.nodeSearchService.nodeFilters)
const selectedFilterName = ref(filters.value[0]?.name)
const selectedFilter = computed<
  OptionFilter<ComfyNodeDefImpl, string> | undefined
>(() =>
  filters.value.find((filter) => filter.name === selectedFilterName.value),
)
const filterValues = computed(() =>
  (selectedFilter.value?.optionSearch.data ?? []).map((value) => ({
    name: value,
    value,
  })),
)
const selectedFilterValue = ref<string>('')

const emit = defineEmits<{
  (
    event: 'addFilter',
    filterAndValue: OptionFilterWithValue<ComfyNodeDefImpl, string>,
  ): void
}>()

const updateSelectedFilterValue = () => {
  if (
    filterValues.value.some(({ value }) => value === selectedFilterValue.value)
  ) {
    return
  }
  selectedFilterValue.value = String(filterValues.value[0]?.value ?? '')
}

watch(selectedFilterName, updateSelectedFilterValue, { immediate: true })

const submit = () => {
  if (!selectedFilter.value) {
    return
  }
  emit('addFilter', {
    filterDef: selectedFilter.value,
    value: selectedFilterValue.value,
  })
}
</script>
