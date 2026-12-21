<template>
  <section class="flex flex-col gap-4" data-testid="mcp-assistant-picker">
    <p v-if="targets === 'cloud'" class="m-0 text-sm text-muted-foreground">
      {{ $t('mcpSettings.cloud.description') }}
    </p>

    <div v-if="targets === 'cloud'" class="flex flex-col gap-2">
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

    <slot name="before-assistants" />

    <div class="border-t" role="separator" />

    <div class="@container flex flex-col gap-2">
      <span id="mcp-assistant-label" class="text-sm text-muted-foreground">
        {{ $t('mcpSettings.cloud.chooseAssistant') }}
      </span>
      <ToggleGroup
        v-model="selectedId"
        type="single"
        variant="outline"
        :allow-empty="false"
        aria-labelledby="mcp-assistant-label"
        class="grid grid-cols-2 gap-2 @lg:grid-cols-3 @3xl:grid-cols-5"
      >
        <ToggleGroupItem
          v-for="assistant in MCP_ASSISTANTS"
          :key="assistant.id"
          :value="assistant.id"
          size="lg"
          class="h-12 w-full justify-start gap-3 rounded-lg border-solid px-4 data-[state=on]:border-foreground/40"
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
              assistant: $t(`mcpSettings.assistants.${selectedId}.name`),
            })
          }}
        </h4>
        <Button
          v-if="plan.action?.kind === 'link'"
          as="a"
          variant="primary"
          :href="plan.action.href"
          target="_blank"
          rel="noopener noreferrer"
          data-testid="mcp-assistant-action"
        >
          {{ $t(plan.action.labelKey) }}
          <i class="icon-[lucide--external-link]" aria-hidden="true" />
        </Button>
        <Button
          v-else-if="plan.action?.kind === 'copy'"
          variant="primary"
          data-testid="mcp-assistant-action"
          @click="copy(plan.action.text)"
        >
          <i class="icon-[lucide--copy]" aria-hidden="true" />
          {{ $t(plan.action.labelKey) }}
        </Button>
      </div>

      <p v-if="plan.noteKey" class="m-0 text-sm text-muted-foreground">
        {{ $t(plan.noteKey) }}
      </p>

      <p
        v-if="targets !== 'cloud' && !needsInstall"
        class="m-0 text-sm text-muted-foreground"
      >
        {{ $t('mcpSettings.local.steps.desktopInstalled') }}
      </p>

      <div
        v-if="needsInstall && targets !== 'cloud'"
        class="flex flex-col gap-2"
      >
        <p class="m-0 text-sm text-muted-foreground">
          {{ $t('mcpSettings.local.steps.installFirst') }}
        </p>
        <pre
          class="m-0 overflow-x-auto rounded-md bg-background p-3 font-mono text-xs"
          >{{ LOCAL_MCP_INSTALL_COMMAND }}</pre>
      </div>

      <div
        v-for="block in plan.blocks"
        :key="block.code"
        class="flex flex-col gap-2"
        data-testid="mcp-setup-code"
      >
        <div
          v-if="block.labelKey"
          class="flex items-center justify-between gap-3"
        >
          <span class="text-sm text-muted-foreground">
            {{ $t(block.labelKey) }}
          </span>
          <Button variant="muted-textonly" size="sm" @click="copy(block.code)">
            <i class="icon-[lucide--copy]" aria-hidden="true" />
            {{ $t('mcpSettings.cloud.copy') }}
          </Button>
        </div>
        <pre
          class="m-0 max-h-48 overflow-auto rounded-md bg-background p-3 font-mono text-xs"
          >{{ block.code }}</pre>
      </div>

      <ol
        v-if="plan.steps.length"
        class="m-0 flex list-decimal flex-col gap-1 pl-5 text-sm text-muted-foreground"
      >
        <li v-for="step in plan.steps" :key="step">
          {{ $t(step) }}
        </li>
        <li data-testid="mcp-test-step">
          {{
            $t('mcpSettings.testStep', {
              assistant: $t(`mcpSettings.assistants.${selectedId}.askName`),
            })
          }}
        </li>
      </ol>

      <Button
        v-if="plan.link"
        as="a"
        variant="secondary"
        class="self-start"
        :href="plan.link.href"
        target="_blank"
        rel="noopener noreferrer"
        data-testid="mcp-assistant-link"
      >
        {{ $t(plan.link.labelKey) }}
        <i class="icon-[lucide--external-link]" aria-hidden="true" />
      </Button>

      <p v-if="plan.showFallback" class="m-0 text-xs text-muted-foreground">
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
import { LOCAL_MCP_INSTALL_COMMAND } from '@/platform/localMcp/localMcpClients'
import type { LocalMcpTools } from '@/platform/localMcp/localMcpClients'
import {
  CLOUD_MCP_URL,
  MCP_ASSISTANTS,
} from '@/platform/mcpSettings/mcpAssistants'
import type { McpAssistantId } from '@/platform/mcpSettings/mcpAssistants'
import { getMcpSetupPlan } from '@/platform/mcpSettings/mcpSetupPlans'
import type { McpTargets } from '@/platform/mcpSettings/mcpSetupPlans'

const {
  targets,
  address,
  tools,
  needsInstall = false,
} = defineProps<{
  targets: McpTargets
  address?: string
  tools?: LocalMcpTools
  needsInstall?: boolean
}>()

const selectedId = ref<McpAssistantId>('claude')
const plan = computed(() =>
  getMcpSetupPlan(selectedId.value, targets, { address, tools }),
)

const { copyToClipboard } = useCopyToClipboard()

async function copy(text: string) {
  await copyToClipboard(text)
}
</script>
