<template>
  <Card
    surface="secondary"
    class="flex flex-col gap-6 p-4"
    data-testid="mcp-assistant-card"
  >
    <div class="flex items-start gap-3">
      <span
        class="grid size-12 shrink-0 place-items-center rounded-lg bg-background"
        aria-hidden="true"
      >
        <i :class="cn(assistant.icon, 'size-5')" />
      </span>
      <div class="flex min-w-0 flex-col">
        <h4 class="m-0 text-base font-semibold">
          {{ $t(`mcpSettings.assistants.${assistant.id}.title`) }}
        </h4>
        <p class="m-0 text-sm text-muted-foreground">
          {{ $t(`mcpSettings.assistants.${assistant.id}.blurb`) }}
        </p>
      </div>
    </div>

    <McpAddButton
      v-if="assistant.addLink"
      :href="assistant.addLink.href"
      :note-key="assistant.addLink.noteKey"
      :assistant="askName"
      @open="track('open_add_to_assistant')"
    />

    <div class="flex flex-col gap-3">
      <h5
        :id="stepsHeadingId"
        class="m-0 text-sm font-medium text-muted-foreground"
      >
        {{ $t(assistant.addLink ? 'mcpSettings.byHand' : 'mcpSettings.steps') }}
      </h5>
      <McpSetupSteps
        :steps="assistant.steps"
        :aria-labelledby="stepsHeadingId"
        @copy="copy"
        @track="track"
      />
    </div>

    <p class="m-0 text-sm/6">
      {{ $t('mcpSettings.testStep', { assistant: askName }) }}
    </p>

    <McpDisconnectSection :disconnect="assistant.disconnect" @copy="copy" />
  </Card>
</template>

<script setup lang="ts">
import Card from '@comfyorg/design-system/card/Card'
import { cn } from '@comfyorg/tailwind-utils'
import { useTelemetry } from '@comfyorg/telemetry'
import type { McpSettingsAction } from '@comfyorg/telemetry/types'
import { TelemetryEvents } from '@comfyorg/telemetry/types'
import { computed, useId } from 'vue'
import { useI18n } from 'vue-i18n'

import { useCopyToClipboard } from '@/composables/useCopyToClipboard'
import McpAddButton from '@/platform/mcpSettings/components/McpAddButton.vue'
import McpDisconnectSection from '@/platform/mcpSettings/components/McpDisconnectSection.vue'
import McpSetupSteps from '@/platform/mcpSettings/components/McpSetupSteps.vue'
import type {
  McpAssistant,
  McpCopyValue,
} from '@/platform/mcpSettings/mcpAssistants'

const { assistant } = defineProps<{ assistant: McpAssistant }>()

const { t } = useI18n()
const { copyToClipboard } = useCopyToClipboard()
const stepsHeadingId = useId()

const askName = computed(() =>
  t(`mcpSettings.assistants.${assistant.id}.askName`),
)

function track(action: McpSettingsAction) {
  useTelemetry()?.trackMcpSettingsEvent({
    name: TelemetryEvents.MCP_SETTINGS_ACTION_TAKEN,
    properties: { assistant: assistant.telemetryId, action },
  })
}

async function copy({ value, action }: McpCopyValue) {
  if (await copyToClipboard(value)) track(action)
}
</script>
