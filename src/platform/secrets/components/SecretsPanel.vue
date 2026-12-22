<template>
  <div class="flex h-full flex-col">
    <div class="text-sm">
      <h2 class="text-2xl font-bold">{{ $t('secrets.title') }}</h2>
      <p class="mt-1 text-muted-foreground">
        {{ $t('secrets.description') }}
      </p>
      <p class="mt-1 text-muted-foreground">
        {{ $t('secrets.descriptionUsage') }}
      </p>
    </div>

    <div class="my-4 border-t" />

    <div class="my-4 flex items-center justify-between">
      <h3 class="my-0 text-lg font-semibold">
        {{ $t('secrets.modelProviders') }}
      </h3>
      <Button @click="openCreateDialog">
        <i class="mr-1 icon-[lucide--plus]" />
        {{ $t('secrets.addSecret') }}
      </Button>
    </div>

    <div v-if="loading" class="flex items-center justify-center py-8">
      <AppSpinner class="size-8" />
    </div>

    <div
      v-else-if="secrets.length === 0"
      class="py-4 text-center text-sm text-muted-foreground"
    >
      {{ $t('secrets.noSecrets') }}
    </div>

    <div v-else class="flex flex-col gap-3">
      <SecretListItem
        v-for="secret in secrets"
        :key="secret.id"
        :secret
        :loading="operatingSecretId === secret.id"
        :disabled="operatingSecretId !== null"
        @edit="openEditDialog(secret)"
        @delete="confirmDelete(secret)"
      />
    </div>

    <SecretFormDialog
      v-model:visible="createDialogVisible"
      mode="create"
      :existing-providers
      :available-providers
      @saved="fetchSecrets"
    />

    <SecretFormDialog
      v-model:visible="editDialogVisible"
      mode="edit"
      :secret="selectedSecret"
      :existing-providers
      :available-providers
      @saved="fetchSecrets"
    />
  </div>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'

import AppSpinner from '@/components/common/AppSpinner.vue'
import { showConfirmDialog } from '@/components/dialog/confirm/confirmDialog'
import { useSecrets } from '@/platform/secrets/composables/useSecrets'
import type { SecretMetadata } from '@/platform/secrets/types'
import { useDialogStore } from '@/stores/dialogStore'

import SecretFormDialog from './SecretFormDialog.vue'
import SecretListItem from './SecretListItem.vue'

const { t } = useI18n()
const dialogStore = useDialogStore()

const {
  loading,
  secrets,
  availableProviders,
  operatingSecretId,
  existingProviders,
  fetchSecrets,
  fetchProviders,
  deleteSecret,
} = useSecrets()

const createDialogVisible = ref(false)
const editDialogVisible = ref(false)
const selectedSecret = ref<SecretMetadata | undefined>()

function openCreateDialog() {
  createDialogVisible.value = true
}

function openEditDialog(secret: SecretMetadata) {
  selectedSecret.value = secret
  editDialogVisible.value = true
}

function confirmDelete(secret: SecretMetadata) {
  const dialog = showConfirmDialog({
    headerProps: { title: t('secrets.deleteConfirmTitle') },
    props: {
      promptText: t('secrets.deleteConfirmMessage', { name: secret.name }),
    },
    footerProps: {
      cancelText: t('g.cancel'),
      confirmText: t('g.delete'),
      confirmVariant: 'destructive',
      onCancel: () => dialogStore.closeDialog(dialog),
      onConfirm: async () => {
        dialogStore.closeDialog(dialog)
        await deleteSecret(secret)
      },
    },
  })
}

fetchSecrets()
fetchProviders()
</script>
