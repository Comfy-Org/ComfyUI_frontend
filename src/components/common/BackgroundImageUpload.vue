<template>
  <div class="flex gap-2 max-sm:w-full">
    <Input
      v-model="modelValue"
      class="flex-1"
      :placeholder="$t('g.imageUrl')"
    />
    <Button
      :tooltip="$t('g.upload')"
      class="shrink-0"
      variant="secondary"
      size="sm"
      :aria-label="$t('g.upload')"
      :disabled="isUploading"
      @click="triggerFileInput"
    >
      <i
        :class="
          isUploading
            ? 'icon-[lucide--loader-circle] animate-spin motion-reduce:animate-none'
            : 'icon-[lucide--upload]'
        "
      />
    </Button>
    <Button
      :tooltip="$t('g.clear')"
      class="shrink-0"
      variant="destructive"
      size="sm"
      :aria-label="$t('g.clear')"
      :disabled="!modelValue"
      @click="clearImage"
    >
      <i class="icon-[lucide--trash-2]" />
    </Button>
    <input
      ref="fileInput"
      type="file"
      class="hidden"
      accept="image/*"
      @change="handleFileUpload"
    />
  </div>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import Input from '@comfyorg/design-system/input/Input'
import { getErrorMessage } from '@comfyorg/shared-frontend-utils/errorUtil'
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { useToast } from '@/components/ui/toast/toastStore'
import { appendCloudResParam } from '@/platform/distribution/cloudPreviewUtil'
import { api } from '@/scripts/api'

const { t } = useI18n()

const modelValue = defineModel<string>()

const fileInput = ref<HTMLInputElement | null>(null)
const isUploading = ref(false)

const triggerFileInput = () => {
  fileInput.value?.click()
}

const uploadFile = async (file: File): Promise<string | null> => {
  const body = new FormData()
  body.append('image', file)
  body.append('subfolder', 'backgrounds')

  const resp = await api.fetchApi('/upload/image', {
    method: 'POST',
    body,
  })

  if (resp.status !== 200) {
    useToast().warning(
      t('g.uploadFailed', { reason: `${resp.status} - ${resp.statusText}` }),
    )
    return null
  }

  const data = await resp.json()
  return data.subfolder ? `${data.subfolder}/${data.name}` : data.name
}

const handleFileUpload = async (event: Event) => {
  const target = event.target as HTMLInputElement
  if (target.files && target.files[0]) {
    const file = target.files[0]

    isUploading.value = true
    try {
      const uploadedPath = await uploadFile(file)
      if (uploadedPath) {
        // Set the value to the API view URL with subfolder parameter
        const params = new URLSearchParams({
          filename: uploadedPath,
          type: 'input',
          subfolder: 'backgrounds',
        })
        appendCloudResParam(params, file.name)
        modelValue.value = `/api/view?${params.toString()}`
      }
    } catch (error) {
      useToast().warning(
        t('g.uploadFailed', {
          reason: getErrorMessage(error) ?? t('g.unknownError'),
        }),
      )
    } finally {
      isUploading.value = false
    }
  }
}

const clearImage = () => {
  modelValue.value = ''
  if (fileInput.value) {
    fileInput.value.value = ''
  }
}
</script>
