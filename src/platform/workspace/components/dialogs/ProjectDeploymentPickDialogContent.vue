<template>
  <AppDialogPanel
    body-class="flex flex-col gap-4 text-sm text-foreground"
    @close="onResult(undefined)"
  >
    <template #title>
      {{ $t('deploymentSwitcher.projectSwitchDialog.title') }}
    </template>

    <p class="m-0 wrap-break-word">
      {{
        $t(
          'deploymentSwitcher.projectSwitchDialog.body',
          { project: projectName },
          { escapeParameter: false },
        )
      }}
    </p>

    <div class="flex flex-col gap-1.5">
      <label :for="selectId" class="text-xs text-muted-foreground">
        {{ $t('deploymentSwitcher.runOn') }}
      </label>
      <Select v-model="selected">
        <SelectTrigger
          :id="selectId"
          size="lg"
          data-testid="project-deployment-pick-select"
        >
          <SelectValue
            :placeholder="
              $t('deploymentSwitcher.projectSwitchDialog.placeholder')
            "
          >
            <span
              v-if="selectedOption"
              class="flex min-w-0 items-center gap-2 text-sm"
            >
              <DeploymentStatusIcon
                :tone="selectedOption.tone"
                icon-class="size-4"
                ring-class="ring-2 ring-secondary"
              />
              <span class="truncate">{{ selectedOption.title }}</span>
              <span
                v-if="selectedOption.name"
                class="shrink-0 text-muted-foreground"
              >
                {{ selectedOption.name }}
              </span>
              <span
                v-if="selectedOption.detail"
                class="shrink-0 text-muted-foreground"
              >
                {{ selectedOption.detail }}
              </span>
            </span>
          </SelectValue>
        </SelectTrigger>
        <SelectContent>
          <SelectItem
            v-for="option in options"
            :key="option.value"
            :value="option.value"
            text-class="flex min-w-0 flex-1 items-center gap-2 text-xs"
            class="py-2"
            :data-testid="`project-pick-option-${option.deploymentId ?? 'cloud'}`"
          >
            <DeploymentStatusIcon
              :tone="option.tone"
              icon-class="size-4"
              ring-class="ring-2 ring-background"
            />
            <span class="truncate text-foreground">{{ option.title }}</span>
            <span v-if="option.name" class="shrink-0 text-muted-foreground">
              {{ option.name }}
            </span>
            <span v-if="option.detail" class="shrink-0 text-muted-foreground">
              {{ option.detail }}
            </span>
          </SelectItem>
        </SelectContent>
      </Select>
    </div>

    <template #footer>
      <Button
        variant="secondary"
        size="lg"
        data-testid="project-deployment-pick-not-now"
        @click="onResult(undefined)"
      >
        {{ $t('deploymentSwitcher.projectSwitchDialog.notNow') }}
      </Button>
      <Button
        variant="inverted"
        size="lg"
        :disabled="selected === undefined"
        data-testid="project-deployment-pick-done"
        @click="confirm"
      >
        {{ $t('deploymentSwitcher.projectSwitchDialog.done') }}
      </Button>
    </template>
  </AppDialogPanel>
</template>

<script setup lang="ts">
import { computed, ref, useId } from 'vue'

import Button from '@comfyorg/design-system/button/Button'
import Select from '@comfyorg/design-system/select/Select'
import SelectContent from '@comfyorg/design-system/select/SelectContent'
import SelectItem from '@comfyorg/design-system/select/SelectItem'
import SelectTrigger from '@comfyorg/design-system/select/SelectTrigger'
import SelectValue from '@comfyorg/design-system/select/SelectValue'
import AppDialogPanel from '@/components/dialog/AppDialogPanel.vue'
import type { WorkspaceDeployment } from '@/platform/workspace/api/workspaceApi'
import DeploymentStatusIcon from '@/platform/workspace/components/DeploymentStatusIcon.vue'
import {
  COMFY_CLOUD_ROW,
  useDeploymentLabels,
} from '@/platform/workspace/composables/useDeploymentLabels'

const { projectName, sharedCloudAllowed, deployments, onResult } = defineProps<{
  projectName: string
  sharedCloudAllowed: boolean
  deployments: readonly WorkspaceDeployment[]
  onResult: (deploymentId: string | null | undefined) => void
}>()

const selectId = useId()
const selected = ref<string | undefined>(undefined)
const { deploymentRowLabels } = useDeploymentLabels()

const options = computed(() => [
  ...(sharedCloudAllowed ? [deploymentRowLabels(null)] : []),
  ...deployments.map((deployment) => deploymentRowLabels(deployment)),
])

const selectedOption = computed(() =>
  options.value.find((option) => option.value === selected.value),
)

function confirm() {
  if (selected.value === undefined) return
  onResult(selected.value === COMFY_CLOUD_ROW ? null : selected.value)
}
</script>
