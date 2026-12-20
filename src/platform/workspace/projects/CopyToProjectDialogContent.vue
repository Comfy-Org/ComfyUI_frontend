<template>
  <AppDialogPanel
    class="max-w-125"
    body-class="flex flex-col gap-4 text-sm"
    @close="close"
  >
    <template #title>{{ $t('projects.copy.title') }}</template>

    <p v-if="options.length" class="text-muted-foreground">
      {{ $t('projects.copy.intro', { name: workflowName }) }}
    </p>

    <div class="flex flex-col gap-2">
      <span class="font-semibold">{{ $t('projects.copy.project') }}</span>
      <SingleSelect
        v-model="destinationId"
        :options
        :accessible-label="$t('projects.copy.project')"
        :label="selectLabel"
        :disabled="copying || !options.length"
        :searchable="options.length > SEARCH_FROM"
        :search-label="$t('projects.copy.search')"
        :search-placeholder="$t('projects.copy.search')"
        :empty-text="$t('projects.copy.noProjects')"
      />
      <Message v-if="!options.length" severity="info">
        {{ $t('projects.copy.noProjectsMessage') }}
      </Message>
      <span v-else class="text-muted-foreground">
        {{ $t('projects.copy.hint') }}
      </span>
    </div>

    <CopyToProjectCarriedOver v-if="options.length" />

    <template #footer>
      <Button variant="muted-textonly" @click="close">
        {{ $t('g.cancel') }}
      </Button>
      <Button
        variant="inverted"
        size="lg"
        :loading="copying"
        :disabled="!destination"
        @click="copy"
      >
        {{ $t('g.copy') }}
      </Button>
    </template>
  </AppDialogPanel>
</template>

<script setup lang="ts">
import type { WorkflowResponse } from '@comfyorg/ingest-types'
import { reportError } from '@comfyorg/telemetry/reportError'
import { computed, onBeforeUnmount, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'
import Message from '@comfyorg/design-system/message/Message'
import SingleSelect from '@comfyorg/design-system/single-select/SingleSelect'

import AppDialogPanel from '@/components/dialog/AppDialogPanel.vue'
import { useToast } from '@/components/ui/toast/toastStore'
import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'
import CopyToProjectCarriedOver from '@/platform/workspace/projects/CopyToProjectCarriedOver.vue'
import { COPY_TO_PROJECT_DIALOG_KEY } from '@/platform/workspace/projects/projectDialogKeys'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import { trackWorkflowCopied } from '@/platform/workspace/projects/projectsTelemetry'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { copyDestinations } from '@/platform/workspace/projects/copyDestinations'
import { openCopiedWorkflow } from '@/platform/workspace/projects/openCopiedWorkflow'
import { projectWorkflowsApi } from '@/platform/workspace/projects/projectWorkflowsApi'
import { workflowCopyApi } from '@/platform/workspace/projects/workflowCopyApi'
import { useDialogStore } from '@/stores/dialogStore'
import type { ToastId } from '@/types/toastId'

const SEARCH_FROM = 7

const { workflowName, mirrorName, sourceWorkflow } = defineProps<{
  workflowName: string
  mirrorName: string
  sourceWorkflow?: { id: string; latestVersion: number }
}>()

const { t } = useI18n()
const toast = useToast()
const dialogStore = useDialogStore()
const projectsStore = useProjectsStore()
const workflowStore = useWorkflowStore()

const destinations = computed(() => copyDestinations(projectsStore.projects))
const options = computed(() =>
  destinations.value.map(({ id, name }) => ({ value: id, name })),
)

const picked = ref<string | undefined>()
const destinationId = computed({
  get: () =>
    picked.value ??
    (destinations.value.length === 1 ? destinations.value[0].id : undefined),
  set: (id) => (picked.value = id === undefined ? undefined : String(id)),
})
const destination = computed(() =>
  destinations.value.find(({ id }) => id === destinationId.value),
)
const selectLabel = computed(() =>
  options.value.length
    ? t('projects.copy.selectProject')
    : t('projects.copy.noProjects'),
)

const copying = ref(false)
let disposed = false

function close() {
  dialogStore.closeDialog({ key: COPY_TO_PROJECT_DIALOG_KEY })
}

async function forkIntoTarget(
  targetId: string,
): Promise<WorkflowResponse | undefined> {
  if (sourceWorkflow) {
    return await projectWorkflowsApi.fork(
      sourceWorkflow.id,
      { source_version: sourceWorkflow.latestVersion },
      targetId,
    )
  }
  const source = await workflowCopyApi.findMirror(mirrorName)
  if (!source) {
    toast.error(t('projects.copy.notSynced'))
    return undefined
  }
  return await workflowCopyApi.fork(source, targetId)
}

function handleCopyError(cause: unknown): void {
  const refused =
    cause instanceof WorkspaceApiError &&
    cause.status !== undefined &&
    cause.status < 500
  if (!refused) {
    reportError(cause, {
      errorType: 'failure_copying_workflow',
      surface: 'workspace',
    })
  }
  toast.error(
    cause instanceof Error && cause.message
      ? cause.message
      : t('g.unknownError'),
  )
}

function notifyCopySuccess(
  target: { id: string; name: string },
  copied: WorkflowResponse,
): void {
  if (projectsStore.selectedProject?.id === target.id) {
    void workflowStore.syncWorkflows()
  }
  let toastId: ToastId | undefined
  let opening = false
  toastId = toast.success(t('projects.copy.copied', { project: target.name }), {
    description: t('projects.copy.copiedDescription', {
      name: workflowName,
      project: target.name,
    }),
    ...(projectsStore.available
      ? {
          action: {
            label: t('projects.copy.openCopy'),
            onClick: () => {
              if (opening) return
              opening = true
              void openCopiedWorkflow(target.id, copied, toastId).finally(
                () => {
                  opening = false
                },
              )
            },
          },
        }
      : {}),
  })
}

async function copy() {
  const target = destination.value
  if (!target || copying.value) return
  copying.value = true
  let forked = false
  try {
    const copied = await forkIntoTarget(target.id)
    if (!copied) {
      trackWorkflowCopied({
        outcome: 'failed',
        destinationIsDefault: target.is_default,
      })
      return
    }
    forked = true
    trackWorkflowCopied({
      outcome: 'succeeded',
      destinationIsDefault: target.is_default,
    })
    notifyCopySuccess(target, copied)
    if (!disposed) close()
  } catch (cause) {
    if (forked) {
      reportError(cause, {
        errorType: 'failure_copying_workflow',
        surface: 'workspace',
      })
      if (!disposed) close()
      return
    }
    trackWorkflowCopied({
      outcome: 'failed',
      destinationIsDefault: target.is_default,
    })
    handleCopyError(cause)
  } finally {
    copying.value = false
  }
}

onBeforeUnmount(() => {
  disposed = true
})
</script>
