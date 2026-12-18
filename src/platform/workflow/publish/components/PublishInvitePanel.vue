<template>
  <div class="flex w-80 flex-col gap-4 p-4" data-testid="publish-invite">
    <div class="flex flex-col gap-1">
      <h3 class="my-0 text-sm font-semibold">
        {{ $t('publishPrototype.inviteTitle', { workspace }) }}
      </h3>
      <p class="my-0 text-xs/5 text-muted-foreground">
        {{
          building
            ? $t('publishPrototype.inviteWhileBuilding')
            : $t('publishPrototype.inviteReady', { workspace })
        }}
      </p>
    </div>

    <template v-if="freeWorkspace">
      <p class="my-0 text-xs/5">{{ $t('publishPrototype.paidPlanNeeded') }}</p>
      <div class="flex justify-end">
        <Button variant="inverted" size="md">
          {{ $t('publishPrototype.upgrade') }}
        </Button>
      </div>
    </template>

    <template v-else>
      <form class="flex gap-2" @submit.prevent="submit">
        <Input
          v-model="draft"
          type="text"
          inputmode="email"
          autocomplete="off"
          :placeholder="$t('publishPrototype.emailPlaceholder')"
          :aria-label="$t('publishPrototype.emailPlaceholder')"
          class="h-8 px-2 text-xs"
          data-testid="publish-invite-input"
        />
        <Button
          type="submit"
          variant="inverted"
          size="md"
          :disabled="validEmails.length === 0"
          data-testid="publish-invite-send"
        >
          {{ $t('publishPrototype.invite') }}
        </Button>
      </form>
      <ul
        v-if="invites.length > 0"
        class="my-0 flex list-none flex-col gap-1 p-0"
      >
        <li
          v-for="invite in invites"
          :key="invite.email"
          class="flex items-center gap-2 text-xs"
        >
          <span
            class="grid size-5 shrink-0 place-items-center rounded-full bg-secondary text-[10px] uppercase"
            aria-hidden="true"
          >
            {{ invite.email.charAt(0) }}
          </span>
          <span class="min-w-0 flex-1 truncate">{{ invite.email }}</span>
          <span class="text-muted-foreground">
            {{ $t('publishPrototype.pending') }}
          </span>
          <Button
            variant="muted-textonly"
            size="icon-sm"
            :aria-label="
              $t('publishPrototype.removeInvite', { email: invite.email })
            "
            @click="emit('remove', invite.email)"
          >
            <i class="icon-[lucide--x] size-3.5" />
          </Button>
        </li>
      </ul>
    </template>
  </div>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import Input from '@comfyorg/design-system/input/Input'
import { computed, ref } from 'vue'

import {
  isValidEmail,
  parseEmails
} from '@/platform/workflow/publish/publishPrototype'

const { workspace, building, freeWorkspace, invites } = defineProps<{
  workspace: string
  building: boolean
  freeWorkspace: boolean
  invites: { email: string }[]
}>()

const emit = defineEmits<{
  send: [emails: string[]]
  remove: [email: string]
}>()

const draft = ref('')
const validEmails = computed(() =>
  parseEmails(draft.value).filter(isValidEmail)
)

function submit() {
  if (validEmails.value.length === 0) return
  emit('send', validEmails.value)
  draft.value = parseEmails(draft.value)
    .filter((email) => !isValidEmail(email))
    .join(', ')
}
</script>
