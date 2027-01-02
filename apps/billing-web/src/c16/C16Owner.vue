<script setup lang="ts">
import { buttonVariants } from '@comfyorg/design-system/button.variants'
import { computed, ref, shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'

import { execute } from './run'
import type { Action, State } from './run'
import type { Bound } from './scope'
import { terms } from './terms'

const { owner } = defineProps<{ owner: Bound }>()
const { t } = useI18n()
const state = shallowRef<State>({ kind: 'start' })
const confirmed = ref(false)
const busy = computed(() => state.value.kind === 'busy')
const button = buttonVariants({ size: 'lg', variant: 'secondary' })
const primary = buttonVariants({ size: 'lg', variant: 'inverted' })
const recovery = computed(
  () => state.value.kind === 'hold' && 'plan' in state.value,
)
const confirmKey = computed(() =>
  recovery.value
    ? 'c16.confirmRecovery'
    : state.value.kind === 'quoted'
      ? 'c16.confirmEnable'
      : 'c16.confirmDisable',
)
const details = computed(() => {
  const current = state.value
  if (!('plan' in current)) return ''
  const { plan, spent } = current
  return t('c16.terms', {
    plan,
    spent,
    threshold: terms[plan].threshold_credits,
    target: terms[plan].target_credits,
  })
})

async function act(action: Action) {
  if (busy.value) return
  const before = state.value
  const consent = confirmed.value
  confirmed.value = false
  state.value = { kind: 'busy' }
  state.value = await execute(owner, before, action, consent)
}
</script>
<template>
  <main
    class="fixed inset-0 overflow-auto bg-background px-4 py-8 font-inter text-foreground"
  >
    <section
      class="mx-auto flex max-w-xl flex-col gap-5 rounded-2xl border border-border p-6"
      :aria-busy="busy"
    >
      <h1 class="text-2xl font-semibold">{{ t('c16.title') }}</h1>
      <p role="status">{{ t('c16.' + state.kind) }}</p>
      <p v-if="details" class="tabular-nums">{{ details }}</p>
      <button
        type="button"
        :class="button"
        :disabled="busy"
        @click="act('read')"
      >
        {{ t('c16.read') }}
      </button>
      <button
        v-if="state.kind === 'ready'"
        type="button"
        :class="button"
        @click="act('preview')"
      >
        {{ t('c16.preview') }}
      </button>
      <template
        v-if="state.kind === 'quoted' || state.kind === 'enabled' || recovery"
      >
        <label class="flex cursor-pointer items-start gap-3 text-sm">
          <input
            v-model="confirmed"
            type="checkbox"
            class="mt-1 size-5 shrink-0"
          />
          {{ t(confirmKey) }}
        </label>
        <button
          v-if="state.kind === 'quoted'"
          type="button"
          :class="primary"
          :disabled="!confirmed"
          @click="act('enable')"
        >
          {{ t('c16.enable') }}
        </button>
        <button
          v-else
          type="button"
          :class="button"
          :disabled="!confirmed"
          @click="act('disable')"
        >
          {{ t('c16.disable') }}
        </button>
      </template>
      <p class="text-xs text-muted-foreground">{{ t('c16.caution') }}</p>
    </section>
  </main>
</template>
