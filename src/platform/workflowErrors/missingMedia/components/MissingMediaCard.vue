<template>
  <div class="px-3">
    <TransitionGroup
      tag="ul"
      name="list-scale"
      class="relative m-0 list-none space-y-1 p-0"
    >
      <li
        v-for="item in missingMediaItems"
        :key="item.key"
        data-testid="missing-media-row"
        :aria-current="
          highlightedNodeIds?.has(item.nodeId) ? 'true' : undefined
        "
        class="min-w-0"
      >
        <CopyErrorMenu
          :problem="
            () => [
              {
                category: 'missing_media',
                message: `Missing input “${item.displayItemLabel}”`,
                nodeId: item.nodeId,
              },
            ]
          "
          @locate="emit('locateNode', item.nodeId)"
        >
          <div
            :class="
              cn(
                'flex min-w-0 items-center gap-2',
                selectionEmphasisClass(highlightedNodeIds?.has(item.nodeId)),
              )
            "
          >
            <span class="flex min-w-0 flex-1">
              <button
                type="button"
                class="m-0 inline max-w-full cursor-pointer appearance-none rounded-sm border-0 bg-transparent p-0 text-left text-xs/relaxed font-normal wrap-break-word text-muted-foreground outline-none hover:text-foreground focus:outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset"
                @click="emit('locateNode', item.nodeId)"
              >
                {{ item.displayItemLabel }}
              </button>
            </span>
            <Button
              data-testid="missing-media-locate-button"
              variant="muted-textonly"
              size="icon-sm"
              class="size-8 shrink-0 hover:text-foreground focus-visible:ring-inset"
              :aria-label="
                t(
                  'rightSidePanel.locateNodeFor',
                  {
                    item: item.displayItemLabel,
                  },
                  { escapeParameter: false },
                )
              "
              @click.stop="emit('locateNode', item.nodeId)"
            >
              <i aria-hidden="true" class="icon-[lucide--locate]" />
            </Button>
          </div>
        </CopyErrorMenu>
      </li>
    </TransitionGroup>
  </div>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import { cn } from '@comfyorg/tailwind-utils'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { resolveMissingMediaItemLabel } from '@/platform/workflowErrors/errorCatalog/errorMessageResolver'
import { getMissingMediaReferences } from '@/platform/workflowErrors/missingMedia/missingMediaGrouping'
import type { MissingMediaGroup } from '@/platform/workflowErrors/missingMedia/types'
import { selectionEmphasisClass } from '@/platform/workflowErrors/panel/selectionEmphasis'
import CopyErrorMenu from '@/prototypes/des1417/frame/CopyErrorMenu.vue'
import { useApp } from '@/scripts/appInstance'
import { getNodeByExecutionId } from '@/utils/graphTraversalUtil'
import { resolveNodeDisplayName } from '@/utils/nodeTitleUtil'

const { missingMediaGroups } = defineProps<{
  missingMediaGroups: MissingMediaGroup[]
  /** Execution node ids to emphasize (current canvas selection). */
  highlightedNodeIds?: Set<string>
}>()

const emit = defineEmits<{
  locateNode: [nodeId: string]
}>()

const { t } = useI18n()

interface MissingMediaItemEntry {
  key: string
  nodeId: string
  displayItemLabel: string
}

const missingMediaItems = computed(() => {
  return getMissingMediaReferences(missingMediaGroups)
    .map(({ mediaItem, nodeRef }) => {
      const nodeId = String(nodeRef.nodeId)
      return {
        key: `${nodeId}:${nodeRef.widgetName}:${mediaItem.name}`,
        nodeId,
        displayItemLabel: getDisplayItemLabel(
          nodeId,
          nodeRef.nodeType ?? mediaItem.representative.nodeType,
          nodeRef.widgetName,
        ),
      }
    })
    .sort(compareMissingMediaItems)
})

function getDisplayItemLabel(
  nodeId: string,
  nodeType: string,
  widgetName: string,
) {
  const nodeDisplayName = getNodeDisplayLabel(nodeId, '')
  return resolveMissingMediaItemLabel({
    nodeDisplayName,
    nodeType,
    widgetName,
  }).displayItemLabel
}

function compareMissingMediaItems(
  a: MissingMediaItemEntry,
  b: MissingMediaItemEntry,
) {
  return (
    a.nodeId.localeCompare(b.nodeId, undefined, { numeric: true }) ||
    a.displayItemLabel.localeCompare(b.displayItemLabel)
  )
}

function getNodeDisplayLabel(nodeId: string, fallback: string): string {
  const graph = useApp().rootGraph
  if (!graph) return fallback
  const node = getNodeByExecutionId(graph, nodeId)
  return resolveNodeDisplayName(node, {
    emptyLabel: fallback,
    untitledLabel: fallback,
  })
}
</script>
