<template>
  <div class="flex flex-col gap-4 pb-6" data-testid="mcp-settings-panel">
    <div class="flex flex-col gap-1">
      <h2 class="m-0 text-2xl font-semibold">{{ $t('mcpSettings.title') }}</h2>
      <p class="m-0 text-sm text-muted-foreground">
        {{ $t('mcpSettings.description') }}
      </p>
    </div>

    <div class="border-t" role="separator" />

    <h3 :id="pickerLabelId" class="m-0 text-lg font-semibold">
      {{ $t('mcpSettings.chooseAssistant') }}
    </h3>

    <div class="@container">
      <ToggleGroup
        v-model="selectedId"
        type="single"
        variant="outline"
        :allow-empty="false"
        :aria-labelledby="pickerLabelId"
        class="grid grid-cols-2 items-stretch gap-2 @lg:grid-cols-3 @3xl:grid-cols-5"
      >
        <ToggleGroupItem
          v-for="item in MCP_ASSISTANTS"
          :key="item.id"
          :value="item.id"
          size="lg"
          class="h-auto min-h-12 w-full justify-start gap-3 rounded-lg border-solid px-4 py-2 data-[state=on]:border-foreground/40"
        >
          <i :class="cn(item.icon, 'size-5 shrink-0')" aria-hidden="true" />
          <span class="min-w-0 text-left text-balance wrap-break-word">
            {{ $t(`mcpSettings.assistants.${item.id}.name`) }}
          </span>
        </ToggleGroupItem>
      </ToggleGroup>
    </div>

    <McpAssistantCard :key="selected.id" :assistant="selected" />
  </div>
</template>

<script setup lang="ts">
import ToggleGroup from '@comfyorg/design-system/toggle-group/ToggleGroup'
import ToggleGroupItem from '@comfyorg/design-system/toggle-group/ToggleGroupItem'
import { cn } from '@comfyorg/tailwind-utils'
import { computed, ref, useId } from 'vue'

import McpAssistantCard from '@/platform/mcpSettings/components/McpAssistantCard.vue'
import { MCP_ASSISTANTS } from '@/platform/mcpSettings/mcpAssistants'
import type { McpAssistantId } from '@/platform/mcpSettings/mcpAssistants'

const pickerLabelId = useId()
const selectedId = ref<McpAssistantId>('claude')
const selected = computed(() =>
  MCP_ASSISTANTS.find((item) => item.id === selectedId.value)!,
)
</script>
