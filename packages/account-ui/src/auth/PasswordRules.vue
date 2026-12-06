<template>
  <div :class="rootClass">
    {{ copy.requirements }}:
    <ul :class="listClass">
      <li :class="checks.length ? undefined : unmetClass">
        {{ copy.length }}
      </li>
      <li :class="checks.uppercase ? undefined : unmetClass">
        {{ copy.uppercase }}
      </li>
      <li :class="checks.lowercase ? undefined : unmetClass">
        {{ copy.lowercase }}
      </li>
      <li :class="checks.number ? undefined : unmetClass">
        {{ copy.number }}
      </li>
      <li :class="checks.special ? undefined : unmetClass">
        {{ copy.special }}
      </li>
    </ul>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'

import type { PasswordRule } from '@comfyorg/account-core/signInSchemas'
import { passwordRuleChecks } from '@comfyorg/account-core/signInSchemas'

export type PasswordRulesCopy = Readonly<
  Record<PasswordRule | 'requirements', string>
>

const { password, copy, rootClass, listClass, unmetClass } = defineProps<{
  password: string
  copy: PasswordRulesCopy
  rootClass?: string
  listClass?: string
  unmetClass?: string
}>()

const checks = computed(() => passwordRuleChecks(password))
</script>
