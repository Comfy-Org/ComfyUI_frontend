<template>
  <div class="flex h-full flex-col justify-between gap-6 text-sm">
    <div class="flex flex-col gap-6">
      <template v-if="linkImport">
        <div class="flex flex-col gap-2">
          <p class="m-0">
            {{ $t('assetBrowser.uploadModelDescription1Generic') }}
          </p>
          <div>
            <p class="m-0 text-muted-foreground">
              {{ $t('assetBrowser.uploadModelDescription2Generic') }}
            </p>
            <span class="mt-2 inline-flex flex-wrap items-center gap-1">
              <span class="inline-flex items-center gap-1">
                <img
                  :src="civitaiIcon"
                  :alt="$t('assetBrowser.providerCivitai')"
                  class="size-4"
                />
                <a
                  :href="civitaiUrl"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="text-muted-foreground underline"
                >
                  {{ $t('assetBrowser.providerCivitai') }}</a
                ><span>,</span>
              </span>
              <span class="inline-flex items-center gap-1">
                <img
                  :src="huggingFaceIcon"
                  :alt="$t('assetBrowser.providerHuggingFace')"
                  class="size-4"
                />
                <a
                  :href="huggingFaceUrl"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="text-muted-foreground underline"
                >
                  {{ $t('assetBrowser.providerHuggingFace') }}
                </a>
              </span>
            </span>
          </div>
        </div>

        <div class="flex flex-col gap-2">
          <Input
            v-model="url"
            autofocus
            :placeholder="$t('assetBrowser.genericLinkPlaceholder')"
            data-attr="upload-model-step1-url-input"
          />
          <p v-if="error" class="text-destructive">
            {{ error }}
          </p>
        </div>
      </template>
      <slot />
    </div>

    <div v-if="linkImport" class="flex flex-col gap-6 text-muted-foreground">
      <div v-if="showSecretsHint">
        <i18n-t keypath="assetBrowser.apiKeyHint" tag="span">
          <template #link>
            <Button
              variant="muted-textonly"
              size="unset"
              class="p-0 underline"
              @click="openSecretsSettings"
            >
              {{ $t('assetBrowser.apiKeyHintLink') }}
            </Button>
          </template>
        </i18n-t>
      </div>
      <div>
        {{ $t('assetBrowser.uploadModelHelpFooterText') }}
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import Input from '@comfyorg/design-system/input/Input'
import { computed } from 'vue'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { useSettingsDialog } from '@/platform/settings/composables/useSettingsDialog'

const { flags } = useFeatureFlags()
const settingsDialog = useSettingsDialog()

const showSecretsHint = computed(() => flags.userSecretsEnabled)

function openSecretsSettings() {
  settingsDialog.show('secrets')
}

const { modelValue, linkImport = true } = defineProps<{
  modelValue: string
  error?: string
  linkImport?: boolean
}>()

const emit = defineEmits<{
  'update:modelValue': [value: string]
}>()

const url = computed({
  get: () => modelValue,
  set: (value: string) => emit('update:modelValue', value),
})

const civitaiIcon = '/assets/images/civitai.svg'
const civitaiUrl = 'https://civitai.com/models'
const huggingFaceIcon = '/assets/images/hf-logo.svg'
const huggingFaceUrl = 'https://huggingface.co'
</script>
