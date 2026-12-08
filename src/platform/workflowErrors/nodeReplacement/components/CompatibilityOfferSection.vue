<template>
  <div
    v-if="offer.nodes.length > 0"
    class="overflow-hidden rounded-lg border border-secondary not-first:mt-3"
  >
    <ErrorCardSection
      v-model:collapse="collapse"
      data-testid="compatibility-offer-group"
      :title="t('nodeReplacement.compatibilityOfferTitle')"
      :count="offer.nodes.length"
      severity="notice"
    >
      <div class="flex flex-col items-start gap-2 px-3 pb-2">
        <p class="m-0 text-xs/relaxed text-muted-foreground">
          {{ t('nodeReplacement.compatibilityOfferMessage') }}
        </p>
        <div class="flex gap-2">
          <Button variant="secondary" size="sm" @click="offer.accept()">
            {{
              t(
                'nodeReplacement.useCompatibleReplacement',
                { count: offer.nodes.length },
                offer.nodes.length
              )
            }}
          </Button>
          <Button variant="muted-textonly" size="sm" @click="offer.decline()">
            {{ t('nodeReplacement.skipForNow') }}
          </Button>
        </div>
      </div>
    </ErrorCardSection>
  </div>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import { useI18n } from 'vue-i18n'

import { useCompatibilityOfferStore } from '@/platform/workflowErrors/nodeReplacement/compatibilityOfferStore'
import ErrorCardSection from '@/platform/workflowErrors/panel/ErrorCardSection.vue'

const collapse = defineModel<boolean>('collapse', { default: false })

const { t } = useI18n()
const offer = useCompatibilityOfferStore()
</script>
