<script setup lang="ts">
import { buttonVariants } from '@comfyorg/design-system/button.variants'
import { computed, onUnmounted, ref, shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'

import type { Fixture } from '@/limit/fixture'
import { connectOwner, resolveOwner } from '@/limit/owner'
import type { Owner } from '@/limit/owner'
import { noticeProof, savedTerms } from '@/limit/plan'
import type { Plan } from '@/limit/plan'
import {
  key,
  needsReconciliation,
  previewPlan,
  sameRead,
  saveOnce,
} from '@/limit/run'

const { t } = useI18n()
const page = new AbortController()
onUnmounted(() => page.abort())

const fixture = ref<Fixture>()
const snapshot = shallowRef<Owner>()
const settings = computed(() => snapshot.value?.settings)
const notice = ref('')
const plan = shallowRef<Plan>()
const confirmed = ref(false)
const busy = ref(false)
const message = ref('checking')
const updated = ref('')
const marker = ref<string | null>(null)
const reconciled = ref(false)
const pending = computed(() => marker.value?.endsWith('pending') ?? false)
const requiresCheck = computed(() => needsReconciliation(marker.value))
const canCheck = computed(
  () => !busy.value && !!settings.value && !pending.value,
)
const canSave = computed(() => !busy.value && confirmed.value && !!plan.value)
const hasSavedTerms = computed(
  () => settings.value && savedTerms(settings.value),
)
const canDisable = computed(
  () =>
    !busy.value &&
    marker.value !== 'disable-pending' &&
    (!requiresCheck.value || reconciled.value),
)

const button = buttonVariants({ size: 'lg', variant: 'secondary' })
const primary = buttonVariants({ size: 'lg', variant: 'inverted' })

async function open() {
  try {
    const owner = await resolveOwner(page.signal)
    owner.verify()
    fixture.value = owner.fixture
    message.value = 'start'
  } catch {
    message.value = 'denied'
  }
}
void open()

type Action = 'read' | 'check' | 'save' | 'disable'

function canStart(action: Action) {
  if (busy.value || !fixture.value) return false
  if (action === 'save') return canSave.value
  if (action === 'check') return canCheck.value
  if (action === 'disable') return canDisable.value
  return true
}

async function refresh(action: Action, previous?: Owner) {
  const fresh = await connectOwner(page.signal)
  if (fresh.fixture !== fixture.value) throw new Error()
  const current = localStorage.getItem(key(fresh))
  if (action !== 'read') {
    if (!previous || !sameRead(previous, fresh) || current !== marker.value)
      throw new Error()
  }
  return { fresh, current }
}

async function showRead(fresh: Owner, current: string | null, check: boolean) {
  const proof = await noticeProof(fresh.settings)
  fresh.verify()
  snapshot.value = fresh
  notice.value = proof.slice(0, 12)
  updated.value = new Date().toISOString()
  marker.value = current
  if (check) {
    const checked = await previewPlan(fresh)
    fresh.verify()
    plan.value = checked
  }
  if (pending.value) return 'uncertain'
  return check ? 'quoteOk' : 'readOk'
}

async function run(action: Action) {
  if (!canStart(action)) return
  const checkedRecovery = reconciled.value
  reconciled.value = false
  busy.value = true
  confirmed.value = false
  const previous = snapshot.value
  const expected = plan.value
  snapshot.value = undefined
  plan.value = undefined
  notice.value = ''
  message.value = 'checking'
  let writing = false
  try {
    const { fresh, current } = await refresh(action, previous)
    if (action === 'disable' || action === 'save') {
      writing = true
      await saveOnce(fresh, expected, action, current, checkedRecovery)
      message.value = 'saved'
      return
    }
    message.value = await showRead(fresh, current, action === 'check')
  } catch {
    message.value = writing ? 'uncertain' : 'hold'
  } finally {
    busy.value = false
  }
}

const yesNo = (value: boolean | undefined) =>
  t(value === undefined ? 'limit.unknown' : value ? 'limit.yes' : 'limit.no')
const details = computed(() => {
  const fresh = snapshot.value
  if (!fresh) return []
  const s = fresh.settings
  const skip = s.last_skipped_reload
  return [
    t('limit.state', {
      status: s.status,
      configured: yesNo(s.configured),
      enabled: yesNo(s.enabled),
    }),
    t('limit.setup', {
      available: yesNo(fresh.available),
      setup: fresh.setup ?? t('limit.unknown'),
      tax: yesNo(s.monthly_limit_includes_tax),
    }),
    t('limit.terms', {
      threshold: s.threshold_credits ?? '—',
      target: s.target_credits ?? '—',
    }),
    t('limit.amounts', {
      cap: s.monthly_budget_cents ?? '—',
      spent: s.spent_this_cycle_cents,
    }),
    t('limit.pauses', {
      budget: yesNo(s.paused_by_budget),
      decline: yesNo(s.paused_by_decline),
    }),
    skip?.reason === 'monthly_limit'
      ? t('limit.notice', {
          fingerprint: notice.value,
          total: skip.attempted_total_cents,
          remaining: skip.remaining_limit_cents,
          time: skip.skipped_at,
        })
      : t('limit.noLimitNotice'),
  ]
})
</script>

<template>
  <main
    class="fixed inset-0 overflow-auto bg-background px-4 py-8 font-inter text-foreground"
  >
    <section
      class="mx-auto flex max-w-xl flex-col gap-5 rounded-2xl border border-border p-6"
      :aria-busy="busy"
    >
      <header>
        <p class="text-sm text-muted-foreground">
          {{ t('limit.environment') }}
        </p>
        <h1 class="text-2xl font-semibold">
          {{ t('limit.title') }} {{ fixture }}
        </h1>
      </header>
      <p role="status" class="text-sm">{{ t('limit.' + message) }}</p>
      <template v-if="fixture">
        <div class="flex flex-wrap gap-3">
          <button
            type="button"
            :class="button"
            :disabled="busy"
            @click="run('read')"
          >
            {{ t('limit.read') }}
          </button>
          <button
            type="button"
            :class="button"
            :disabled="!canCheck"
            @click="run('check')"
          >
            {{ t('limit.check') }}
          </button>
        </div>
        <div
          v-if="snapshot"
          class="flex flex-col gap-2 rounded-lg bg-secondary p-4 text-sm wrap-break-word tabular-nums"
        >
          <time>{{ updated }}</time>
          <p v-for="line in details" :key="line">{{ line }}</p>
        </div>
        <template v-if="plan">
          <p>
            {{
              t('limit.estimate', {
                floor: plan.floor,
                threshold: plan.terms.threshold,
                target: plan.terms.target,
                cap: plan.terms.budget,
              })
            }}
          </p>
          <label class="flex cursor-pointer items-start gap-3 text-sm">
            <input
              v-model="confirmed"
              type="checkbox"
              class="mt-1 size-5 shrink-0"
            />
            <span
              >{{ t('limit.confirm') }}
              {{ t('limit.confirm' + plan.step) }}</span
            >
          </label>
          <button
            type="button"
            :class="primary"
            :disabled="!canSave"
            @click="run('save')"
          >
            {{ t('limit.' + plan.step) }}
          </button>
        </template>
        <template v-if="hasSavedTerms">
          <label
            v-if="requiresCheck"
            class="flex cursor-pointer items-start gap-3 text-sm"
          >
            <input
              v-model="reconciled"
              type="checkbox"
              class="mt-1 size-5 shrink-0"
            />
            <span>{{ t('limit.reconcile') }}</span>
          </label>
          <button
            type="button"
            :class="button"
            :disabled="!canDisable"
            @click="run('disable')"
          >
            {{ t('limit.disable') }}
          </button>
        </template>
        <p class="text-xs text-muted-foreground">{{ t('limit.caution') }}</p>
      </template>
    </section>
  </main>
</template>
