<template>
  <ButtonGroup class="shrink-0">
    <Button
      :tooltip="
        hasDisabledUpdatePacks
          ? $t('manager.disabledNodesWontUpdate')
          : $t('manager.updateLatestActiveTooltip')
      "
      variant="primary"
      :size
      class="flex-1 rounded-r-none"
      :disabled="isUpdating || !enabledPacks.length"
      @click="manager.updatePacks(nodePacks)"
    >
      <DotSpinner v-if="isUpdating" duration="1s" />
      <i v-else class="icon-[lucide--refresh-cw]" />
      <span>{{
        nodePacks.length > 1 ? $t('manager.updateAll') : $t('manager.update')
      }}</span>
    </Button>
    <Menu :items="updateOptions" align="end">
      <template #trigger>
        <Button
          variant="primary"
          :size
          class="shrink-0 rounded-l-none border-0 border-l border-solid border-border/50 px-3"
          :disabled="isUpdating || !enabledPacks.length"
          :aria-label="$t('manager.updateOptions')"
        >
          <TinyChevronIcon />
        </Button>
      </template>
    </Menu>
  </ButtonGroup>
</template>

<script setup lang="ts">
import ButtonGroup from '@comfyorg/design-system/button-group/ButtonGroup'
import type { ButtonVariants } from '@comfyorg/design-system/button.variants'
import Button from '@comfyorg/design-system/button/Button'
import DotSpinner from '@comfyorg/design-system/common/DotSpinner'
import TinyChevronIcon from '@comfyorg/design-system/icon/TinyChevronIcon'
import Menu from '@comfyorg/design-system/menu/Menu'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { useComfyManagerStore } from '@/platform/customNodes/manager/stores/comfyManagerStore'
import type { components } from '@/types/comfyRegistryTypes'

type NodePack = components['schemas']['Node']

const {
  nodePacks,
  hasDisabledUpdatePacks,
  size = 'sm',
} = defineProps<{
  nodePacks: NodePack[]
  hasDisabledUpdatePacks?: boolean
  size?: ButtonVariants['size']
}>()

const manager = useComfyManagerStore()
const { t } = useI18n()
const enabledPacks = computed(() =>
  nodePacks.filter((pack) => manager.isPackEnabled(pack.id)),
)
const isUpdating = computed(() =>
  enabledPacks.value.some((pack) => manager.isPackInstalling(pack.id)),
)
const updateOptions = computed(() => [
  {
    label: t('manager.latestActive'),
    tooltip: t('manager.updateLatestActiveTooltip'),
    command: () => manager.updatePacks(nodePacks, 'active'),
  },
  {
    label: t('manager.latestInstallable'),
    tooltip: t('manager.updateLatestInstallableTooltip'),
    command: () => manager.updatePacks(nodePacks, 'installable'),
  },
])
</script>
