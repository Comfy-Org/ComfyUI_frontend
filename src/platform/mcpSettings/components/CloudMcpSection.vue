<template>
  <section class="flex flex-col gap-4" data-testid="mcp-cloud-section">
    <div class="flex flex-col gap-1">
      <h3 v-if="showHeading" class="m-0 text-base font-semibold">
        {{ $t('mcpSettings.cloud.heading') }}
      </h3>
      <p class="m-0 text-sm text-muted-foreground">
        {{ $t('mcpSettings.cloud.description') }}
      </p>
    </div>

    <div class="flex flex-col gap-2">
      <label for="mcp-cloud-address" class="text-sm text-muted-foreground">
        {{ $t('mcpSettings.cloud.address') }}
      </label>
      <InputGroup>
        <InputGroupInput
          id="mcp-cloud-address"
          :model-value="CLOUD_MCP_URL"
          readonly
          class="font-mono"
        />
        <InputGroupAddon align="inline-end">
          <InputGroupButton
            data-testid="mcp-cloud-copy-address"
            @click="copy(CLOUD_MCP_URL)"
          >
            <i class="icon-[lucide--copy]" aria-hidden="true" />
            {{ $t('mcpSettings.cloud.copy') }}
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
    </div>

    <div class="flex flex-col gap-2">
      <span id="mcp-assistant-label" class="text-sm text-muted-foreground">
        {{ $t('mcpSettings.cloud.chooseAssistant') }}
      </span>
      <ToggleGroup
        v-model="selectedId"
        type="single"
        variant="outline"
        :allow-empty="false"
        aria-labelledby="mcp-assistant-label"
        class="flex-wrap justify-start gap-2"
      >
        <ToggleGroupItem
          v-for="assistant in MCP_ASSISTANTS"
          :key="assistant.id"
          :value="assistant.id"
          size="lg"
          class="h-12 flex-auto justify-start gap-3 rounded-lg border-solid px-4 data-[state=on]:border-foreground/40"
          :data-testid="`mcp-assistant-${assistant.id}`"
        >
          <i
            :class="cn(assistant.icon, 'size-5 shrink-0')"
            aria-hidden="true"
          />
          <span class="truncate">
            {{ $t(`mcpSettings.assistants.${assistant.id}.name`) }}
          </span>
        </ToggleGroupItem>
      </ToggleGroup>
    </div>

    <Card
      surface="secondary"
      class="flex flex-col gap-4 p-4"
      data-testid="mcp-assistant-detail"
    >
      <div class="flex flex-wrap items-center justify-between gap-3">
        <h4 class="m-0 text-sm font-semibold">
          {{
            $t('mcpSettings.cloud.addTo', {
              assistant: $t(`mcpSettings.assistants.${selected.id}.name`),
            })
          }}
        </h4>
        <Button
          v-if="selected.action.kind === 'link'"
          as="a"
          variant="primary"
          :href="selected.action.href"
          target="_blank"
          rel="noopener noreferrer"
          data-testid="mcp-assistant-action"
        >
          {{ $t(`mcpSettings.assistants.${selected.id}.action`) }}
          <i class="icon-[lucide--external-link]" aria-hidden="true" />
        </Button>
        <Button
          v-else
          variant="primary"
          data-testid="mcp-assistant-action"
          @click="copy(selected.action.text)"
        >
          <i class="icon-[lucide--copy]" aria-hidden="true" />
          {{ $t(`mcpSettings.assistants.${selected.id}.action`) }}
        </Button>
      </div>

      <pre
        v-if="selected.id === 'claudeCode'"
        class="m-0 overflow-x-auto rounded-md bg-background p-3 font-mono text-xs"
        data-testid="mcp-claude-code-command"
        >{{ CLAUDE_CODE_COMMAND }}</pre>

      <ol
        class="m-0 flex list-decimal flex-col gap-1 pl-5 text-sm text-muted-foreground"
      >
        <li v-for="step in STEP_KEYS" :key="step">
          {{ $t(`mcpSettings.assistants.${selected.id}.${step}`) }}
        </li>
      </ol>

      <p v-if="selected.showFallback" class="m-0 text-xs text-muted-foreground">
        {{ $t('mcpSettings.cloud.fallback') }}
      </p>
    </Card>
  </section>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import Card from '@comfyorg/design-system/card/Card'
import InputGroup from '@comfyorg/design-system/input-group/InputGroup'
import InputGroupAddon from '@comfyorg/design-system/input-group/InputGroupAddon'
import InputGroupButton from '@comfyorg/design-system/input-group/InputGroupButton'
import InputGroupInput from '@comfyorg/design-system/input-group/InputGroupInput'
import ToggleGroup from '@comfyorg/design-system/toggle-group/ToggleGroup'
import ToggleGroupItem from '@comfyorg/design-system/toggle-group/ToggleGroupItem'
import { cn } from '@comfyorg/tailwind-utils'
import { computed, ref } from 'vue'

import { useCopyToClipboard } from '@/composables/useCopyToClipboard'
import {
  CLAUDE_CODE_COMMAND,
  CLOUD_MCP_URL,
  MCP_ASSISTANTS,
} from '@/platform/mcpSettings/mcpAssistants'
import type { McpAssistantId } from '@/platform/mcpSettings/mcpAssistants'

const { showHeading = false } = defineProps<{ showHeading?: boolean }>()

const STEP_KEYS = ['step1', 'step2', 'step3'] as const

const selectedId = ref<McpAssistantId>('claude')
const selected = computed(
  () =>
    MCP_ASSISTANTS.find((assistant) => assistant.id === selectedId.value) ??
    MCP_ASSISTANTS[0],
)

const { copyToClipboard } = useCopyToClipboard()

async function copy(text: string) {
  await copyToClipboard(text)
}
</script>
