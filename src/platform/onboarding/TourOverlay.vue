<template>
  <CoachmarkLanding
    v-if="tour.step?.kind === 'landing'"
    :title="tour.title"
    :message="tour.body"
    :image="tour.step.image"
    :primary-label="tour.primaryLabel"
    :skip-label="tour.skipLabel"
    :waiting-for-target="tour.waitingForTarget"
    @start="tour.next"
    @skip="tour.skip"
  />
  <TourSpotlight
    v-else-if="tour.step?.kind === 'spotlight'"
    :step="tour.step"
    :title="tour.title"
    :body="tour.body"
    :is-last="tour.isLast"
    :can-go-back="tour.canGoBack"
    :primary-label="tour.primaryLabel"
    :skip-label="tour.skipLabel"
    :back-label="tour.backLabel"
    :counted-step-idx="tour.countedStepIdx"
    :counted-steps-total="tour.countedStepsTotal"
    :waiting-for-target="tour.waitingForTarget"
    :step-settled="tour.stepSettled"
    @advance="tour.next"
    @back="tour.back"
    @skip="tour.skip"
  />
</template>

<script setup lang="ts">
import { onScopeDispose } from 'vue'

import {
  defaultTourSlotDeps,
  holdPushedSlotDuringTours,
} from '@/platform/messaging/onboardingTourSlot'

import CoachmarkLanding from './CoachmarkLanding.vue'
import TourSpotlight from './TourSpotlight.vue'
import { useOnboardingTourStore } from './onboardingTourStore'

const tour = useOnboardingTourStore()

onScopeDispose(
  holdPushedSlotDuringTours(
    {
      activeTour: () => tour.activeTour,
      stepSettled: () => tour.stepSettled,
      lastEnding: () => tour.lastEnding,
    },
    defaultTourSlotDeps(),
  ),
)
</script>
