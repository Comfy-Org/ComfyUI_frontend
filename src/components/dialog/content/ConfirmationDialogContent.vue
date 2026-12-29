<template>
  <section
    class="m-2 mt-4 flex flex-col gap-6 wrap-break-word whitespace-pre-wrap"
  >
    <div>
      <span>{{ message }}</span>
      <ul v-if="itemList?.length" class="m-0 mt-2 flex flex-col gap-2 pl-4">
        <li v-for="item of itemList" :key="item">
          {{ item }}
        </li>
      </ul>
      <div
        v-if="hint"
        role="status"
        class="mt-2 flex items-start gap-2 text-sm text-muted-foreground"
      >
        <i class="mt-0.5 icon-[lucide--info]" aria-hidden="true" />
        <span>{{ hint }}</span>
      </div>
    </div>
    <div class="flex shrink-0 flex-wrap justify-end gap-4">
      <div v-if="type === 'overwriteBlueprint'" class="flex flex-col gap-1">
        <div class="flex gap-4">
          <input
            id="doNotAskAgain"
            v-model="doNotAskAgain"
            type="checkbox"
            class="size-4 cursor-pointer"
          />
          <label for="doNotAskAgain">{{
            t('missingModelsDialog.doNotAskAgain')
          }}</label>
        </div>
        <i18n-t
          v-if="doNotAskAgain"
          keypath="missingModelsDialog.reEnableInSettings"
          tag="span"
          class="ml-8 text-sm text-muted-foreground"
        >
          <template #link>
            <Button
              variant="muted-textonly"
              class="p-0 text-sm underline hover:bg-transparent"
              @click="openBlueprintOverwriteSetting"
            >
              {{ t('missingModelsDialog.reEnableInSettingsLink') }}
            </Button>
          </template>
        </i18n-t>
      </div>

      <Button
        v-if="type !== 'info' && type !== 'dirtyClose'"
        variant="secondary"
        autofocus
        @click="onCancel"
      >
        <i class="icon-[lucide--undo-2]" />
        {{ $t('g.cancel') }}
      </Button>
      <Button
        v-if="type === 'default' || type === 'explicitCancel'"
        variant="primary"
        @click="handleConfirm"
      >
        <i class="icon-[lucide--check]" />
        {{ $t('g.confirm') }}
      </Button>
      <Button
        v-else-if="type === 'delete'"
        variant="destructive"
        @click="handleConfirm"
      >
        <i class="icon-[lucide--trash-2]" />
        {{ $t('g.delete') }}
      </Button>
      <Button
        v-else-if="type === 'overwrite' || type === 'overwriteBlueprint'"
        variant="destructive"
        @click="handleConfirm"
      >
        <i class="icon-[lucide--save]" />
        {{ $t('g.overwrite') }}
      </Button>
      <template v-else-if="type === 'dirtyClose'">
        <Button variant="secondary" @click="onDeny">
          <i class="icon-[lucide--x]" />
          {{ denyLabel ?? $t('g.no') }}
        </Button>
        <Button autofocus @click="handleConfirm">
          <i class="icon-[lucide--save]" />
          {{ confirmLabel ?? $t('g.save') }}
        </Button>
      </template>
      <Button
        v-else-if="type === 'discardClose'"
        variant="destructive"
        @click="handleConfirm"
      >
        <i class="icon-[lucide--x]" />
        {{ confirmLabel ?? $t('g.close') }}
      </Button>
      <Button
        v-else-if="type === 'reinstall'"
        variant="destructive"
        @click="handleConfirm"
      >
        <i class="icon-[lucide--eraser]" />
        {{ $t('desktopMenu.reinstall') }}
      </Button>
      <!-- Info - just show an OK button -->
      <Button v-else-if="type === 'info'" variant="primary" @click="onCancel">
        {{ $t('g.ok') }}
      </Button>
      <!-- Invalid - just show a close button. -->
      <Button v-else variant="primary" @click="onCancel">
        <i class="icon-[lucide--x]" />
        {{ $t('g.close') }}
      </Button>
    </div>
  </section>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'

import type { ConfirmationDialogType } from '@/components/dialog/content/confirmationDialogTypes'
import { useSettingsDialog } from '@/platform/settings/composables/useSettingsDialog'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useDialogStore } from '@/stores/dialogStore'

const props = defineProps<{
  message: string
  type: ConfirmationDialogType
  onConfirm: (value?: boolean) => void
  itemList?: string[]
  hint?: string
  denyLabel?: string
  confirmLabel?: string
}>()

const { t } = useI18n()

function onCancel() {
  if (props.type === 'explicitCancel') props.onConfirm(false)
  useDialogStore().closeDialog()
}

function openBlueprintOverwriteSetting() {
  useDialogStore().closeDialog()
  useSettingsDialog().show(undefined, 'Comfy.Workflow.WarnBlueprintOverwrite')
}

const doNotAskAgain = ref(false)

const onDeny = () => {
  props.onConfirm(false)
  useDialogStore().closeDialog()
}

const handleConfirm = () => {
  if (props.type === 'overwriteBlueprint' && doNotAskAgain.value)
    useSettingStore().setInBackground(
      'Comfy.Workflow.WarnBlueprintOverwrite',
      false,
    )
  props.onConfirm(true)
  useDialogStore().closeDialog()
}
</script>
