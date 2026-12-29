<template>
  <BaseModalLayout
    ref="layoutRef"
    :labels="modalLayoutLabels"
    :content-title="$t('comfyHubPublish.title')"
    content-padding="none"
    left-panel-width="16.5rem"
    size="md"
    @close="onClose"
  >
    <template #leftPanelHeaderTitle>
      <h2 class="flex-1 text-base font-semibold select-none">
        {{ $t('comfyHubPublish.title') }}
      </h2>
    </template>

    <template #leftPanel>
      <ComfyHubPublishNav
        v-if="!needsSave"
        :current-step
        @step-click="onStepClick"
      />
    </template>

    <template #header />
    <template #content>
      <div
        v-if="needsSave"
        data-testid="publish-save-prompt"
        class="flex flex-col gap-4 p-6"
      >
        <p class="m-0 text-sm text-muted-foreground">
          {{ $t('comfyHubPublish.unsavedDescription') }}
        </p>
        <label v-if="isTemporary" class="flex flex-col gap-1">
          <span class="text-sm font-medium text-muted-foreground">
            {{ $t('shareWorkflow.workflowNameLabel') }}
          </span>
          <Input
            ref="nameInputRef"
            v-model="workflowName"
            :disabled="isSaving"
            @keydown.enter="() => handleSave()"
          />
        </label>
        <Button
          variant="primary"
          size="lg"
          :loading="isSaving"
          @click="() => handleSave()"
        >
          {{
            isSaving
              ? $t('shareWorkflow.saving')
              : $t('shareWorkflow.saveButton')
          }}
        </Button>
      </div>
      <ComfyHubPublishWizardContent
        v-else
        :current-step
        :form-data
        :is-first-step
        :is-last-step
        :is-publishing
        :is-update="isAlreadyPublished"
        :on-update-form-data="updateFormData"
        :on-go-next="goNext"
        :on-go-back="goBack"
        :on-require-profile="handleRequireProfile"
        :on-gate-complete="handlePublishGateComplete"
        :on-gate-close="handlePublishGateClose"
        :on-publish="handlePublish"
      />
    </template>
  </BaseModalLayout>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import Input from '@comfyorg/design-system/input/Input'
import BaseModalLayout from '@comfyorg/design-system/layout/BaseModalLayout'
import { getErrorMessage } from '@comfyorg/shared-frontend-utils/errorUtil'
import { useAsyncState } from '@vueuse/core'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useModalLayoutLabels } from '@/components/dialog/useModalLayoutLabels'
import { useToast } from '@/components/ui/toast/toastStore'
import { useErrorHandling } from '@/composables/useErrorHandling'
import { useWorkflowService } from '@/platform/workflow/management/services/workflowService'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import ComfyHubPublishNav from '@/platform/workflow/sharing/components/publish/ComfyHubPublishNav.vue'
import ComfyHubPublishWizardContent from '@/platform/workflow/sharing/components/publish/ComfyHubPublishWizardContent.vue'
import { useComfyHubProfileGate } from '@/platform/workflow/sharing/composables/useComfyHubProfileGate'
import { useComfyHubPublishSubmission } from '@/platform/workflow/sharing/composables/useComfyHubPublishSubmission'
import {
  cachePublishPrefill,
  getCachedPrefill,
  useComfyHubPublishWizard,
} from '@/platform/workflow/sharing/composables/useComfyHubPublishWizard'
import { useWorkflowShareService } from '@/platform/workflow/sharing/services/workflowShareService'
import type { ComfyHubPublishFormData } from '@/platform/workflow/sharing/types/comfyHubTypes'

const { onClose } = defineProps<{
  onClose: () => void
}>()

const { t } = useI18n()
const toast = useToast()
const { toastErrorHandler } = useErrorHandling()
const { fetchProfile } = useComfyHubProfileGate()
const { submitToComfyHub } = useComfyHubPublishSubmission()
const shareService = useWorkflowShareService()
const workflowService = useWorkflowService()
const workflowStore = useWorkflowStore()
const {
  currentStep,
  formData,
  isFirstStep,
  isLastStep,
  goToStep,
  goNext,
  goBack,
  openProfileCreationStep,
  closeProfileCreationStep,
  applyPrefill,
} = useComfyHubPublishWizard()
const layoutRef = ref<InstanceType<typeof BaseModalLayout> | null>(null)
const isPublishing = ref(false)

function onStepClick(step: Parameters<typeof goToStep>[0]) {
  goToStep(step)
  layoutRef.value?.closeLeftPanel?.()
}
const isAlreadyPublished = ref(false)
const needsSave = ref(false)
const workflowName = ref('')
const nameInputRef = ref<InstanceType<typeof Input> | null>(null)

const isTemporary = computed(
  () => workflowStore.activeWorkflow?.isTemporary ?? false,
)

function checkNeedsSave() {
  const workflow = workflowStore.activeWorkflow
  needsSave.value = !workflow || workflow.isTemporary || workflow.isModified
  syncWorkflowName()
}

function syncWorkflowName() {
  const workflow = workflowStore.activeWorkflow
  if (workflow) {
    workflowName.value = workflow.filename.replace(/\.json$/i, '')
  }
}

watch(needsSave, async (needs) => {
  if (needs && isTemporary.value) {
    await nextTick()
    nameInputRef.value?.focus()
    nameInputRef.value?.select()
  }
})

const { isLoading: isSaving, execute: handleSave } = useAsyncState(
  async () => {
    const workflow = workflowStore.activeWorkflow
    if (!workflow) return

    const saved = workflow.isTemporary
      ? await workflowService.saveWorkflowAs(workflow, {
          filename: workflowName.value.trim(),
        })
      : await workflowService.saveWorkflow(workflow)
    if (!saved) return

    checkNeedsSave()
    void fetchPublishPrefill()
  },
  undefined,
  {
    immediate: false,
    onError: toastErrorHandler,
  },
)

function handlePublishGateComplete() {
  closeProfileCreationStep()
  void fetchProfile({ force: true })
}

function handlePublishGateClose() {
  closeProfileCreationStep()
}

function handleRequireProfile() {
  openProfileCreationStep()
}

async function handlePublish(): Promise<void> {
  if (isPublishing.value) {
    return
  }

  isPublishing.value = true
  try {
    const outcome = await submitToComfyHub(formData.value)
    if (!outcome.ok) {
      toast.error(t('comfyHubPublish.publishFailedTitle'), {
        description: outcome.message,
      })
      return
    }
    const path = workflowStore.activeWorkflow?.path
    if (path) {
      cachePublishPrefill(path, formData.value)
    }
    toast.success(t('comfyHubPublish.publishSuccessTitle'), {
      description: t('comfyHubPublish.publishSuccessDescription'),
      duration: 5000,
    })
    onClose()
  } catch (error) {
    console.error('Failed to publish workflow:', error)
    const reason = getErrorMessage(error)
    toast.error(t('comfyHubPublish.publishFailedTitle'), {
      description: reason
        ? t('comfyHubPublish.publishFailedDescriptionWithReason', { reason })
        : t('comfyHubPublish.publishFailedDescription'),
    })
  } finally {
    isPublishing.value = false
  }
}

function updateFormData(patch: Partial<ComfyHubPublishFormData>) {
  formData.value = { ...formData.value, ...patch }
}

async function fetchPublishPrefill() {
  const workflow = workflowStore.activeWorkflow
  if (!workflow || workflow.isTemporary) {
    isAlreadyPublished.value = false
    return
  }
  const { path } = workflow

  try {
    const status = await shareService.getPublishStatus(path)
    if (workflowStore.activeWorkflow?.path !== path) return
    isAlreadyPublished.value = status.isPublished
    const prefill = status.isPublished
      ? (status.prefill ?? getCachedPrefill(path))
      : getCachedPrefill(path)
    if (prefill) {
      applyPrefill(prefill)
    }
  } catch (error) {
    if (workflowStore.activeWorkflow?.path !== path) return
    isAlreadyPublished.value = false
    console.warn('Failed to fetch publish prefill:', error)
    const cached = getCachedPrefill(path)
    if (cached) {
      applyPrefill(cached)
    }
  }
}

onMounted(() => {
  checkNeedsSave()
  void fetchProfile()
  void fetchPublishPrefill()
})

watch(
  () => workflowStore.activeWorkflow?.path,
  (newPath, oldPath) => {
    if (isPublishing.value) return
    if (!newPath || newPath === oldPath) return
    syncWorkflowName()
    void fetchPublishPrefill()
  },
)

onBeforeUnmount(() => {
  for (const image of formData.value.exampleImages) {
    if (image.file) {
      URL.revokeObjectURL(image.url)
    }
  }
})

const modalLayoutLabels = useModalLayoutLabels()
</script>
