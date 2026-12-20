<template>
  <form
    data-testid="update-password-dialog"
    class="flex w-96 flex-col gap-6"
    @submit.prevent="onSubmit"
  >
    <PasswordFields />

    <Button type="submit" class="mt-4 h-10" :loading="loading">
      {{ $t('userSettings.updatePassword') }}
    </Button>
  </form>
</template>

<script setup lang="ts">
import { useForm } from 'vee-validate'
import { ref } from 'vue'

import PasswordFields from '@/platform/auth/signin/forms/PasswordFields.vue'
import Button from '@comfyorg/design-system/button/Button'
import { useUpdatePassword } from '@/platform/auth/composables/useUpdatePassword'
import { updatePasswordSchema } from '@/platform/auth/signin/signInSchema'

const { requestSignIn, onSuccess } = defineProps<{
  requestSignIn: () => Promise<boolean>
  onSuccess: () => void
}>()

const updatePassword = useUpdatePassword(requestSignIn)
const loading = ref(false)

const { handleSubmit } = useForm({
  validationSchema: updatePasswordSchema,
  initialValues: { password: '', confirmPassword: '' },
})

const onSubmit = handleSubmit(async ({ password }) => {
  loading.value = true
  try {
    await updatePassword(password)
    onSuccess()
  } finally {
    loading.value = false
  }
})
</script>
