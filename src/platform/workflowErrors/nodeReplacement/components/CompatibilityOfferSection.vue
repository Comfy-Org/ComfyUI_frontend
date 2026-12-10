<template>
  <NoticeSection
    v-model:collapse="collapse"
    data-testid="compatibility-offer-group"
    :title="t('nodeReplacement.compatibilityOfferTitle')"
    :count="offer.nodes.length"
    :message="t('nodeReplacement.compatibilityOfferMessage')"
  >
    <template #buttons>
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
    </template>
  </NoticeSection>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import { useI18n } from 'vue-i18n'

import NoticeSection from '@/platform/workflowErrors/nodeReplacement/components/NoticeSection.vue'
import { useCompatibilityOfferStore } from '@/platform/workflowErrors/nodeReplacement/compatibilityOfferStore'

const collapse = defineModel<boolean>('collapse', { default: false })

const { t } = useI18n()
const offer = useCompatibilityOfferStore()
</script>
