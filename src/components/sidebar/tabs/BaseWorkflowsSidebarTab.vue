<template>
  <SidebarTabTemplate
    :title="title"
    v-bind="$attrs"
    :data-testid="dataTestid"
    class="workflows-sidebar-tab"
  >
    <template #alt-title>
      <slot name="alt-title" />
    </template>
    <template #tool-buttons>
      <Button
        :tooltip="$t('g.refresh')"
        tooltip-side="bottom"
        data-testid="workflows-refresh-button"
        variant="muted-textonly"
        size="icon"
        :aria-label="$t('g.refresh')"
        :aria-busy="workflowStore.isSyncLoading"
        :disabled="workflowStore.isSyncLoading"
        @click="workflowStore.syncWorkflows()"
      >
        <i
          aria-hidden="true"
          data-testid="workflows-refresh-icon"
          :class="
            cn(
              'icon-[lucide--refresh-cw]',
              workflowStore.isSyncLoading && 'animate-spin',
            )
          "
        />
      </Button>
      <slot
        name="header-actions"
        :has-results="filteredPersistedWorkflows.length > 0"
      />
    </template>
    <template #header>
      <SidebarTopArea>
        <SearchInput
          ref="searchBoxRef"
          v-model:model-value="searchQuery"
          :clear-label="$t('g.clear')"
          :accessible-label="
            $t('g.searchPlaceholder', { subject: searchSubject })
          "
          :placeholder="$t('g.searchPlaceholder', { subject: searchSubject })"
          @search="handleSearch"
        />
      </SidebarTopArea>
    </template>
    <template #body>
      <div v-if="!isSearching" class="comfyui-workflows-panel">
        <div
          v-if="workflowTabsPosition === 'Sidebar'"
          class="comfyui-workflows-open"
        >
          <TextDivider
            :text="t('sideToolbar.workflowTab.workflowTreeType.open')"
            type="dashed"
            class="ml-2"
          />
          <TreeExplorer
            v-model:expanded-keys="dummyExpandedKeys"
            :root="renderTreeNode(openWorkflowsTree, WorkflowTreeType.Open)"
            :selection-keys="selectionKeys"
          >
            <template #node="{ node }">
              <TreeExplorerTreeNode :node="node">
                <template #before-label="{ node: treeNode }">
                  <span
                    v-if="
                      treeNode.data?.isModified || !treeNode.data?.isPersisted
                    "
                    >*</span
                  >
                </template>
                <template #actions="{ node: treeNode }">
                  <Button
                    class="close-workflow-button"
                    :variant="
                      workspaceStore.shiftDown ? 'destructive' : 'textonly'
                    "
                    size="icon-sm"
                    :aria-label="$t('g.close')"
                    @click.stop="handleCloseWorkflow(treeNode.data)"
                  >
                    <i class="icon-[lucide--x] size-3" />
                  </Button>
                </template>
              </TreeExplorerTreeNode>
            </template>
          </TreeExplorer>
        </div>
        <div
          v-show="filteredBookmarkedWorkflows.length > 0"
          class="comfyui-workflows-bookmarks"
        >
          <TextDivider
            :text="t('sideToolbar.workflowTab.workflowTreeType.bookmarks')"
            type="dashed"
            class="ml-2"
          />
          <TreeExplorer
            v-model:expanded-keys="dummyExpandedKeys"
            :root="
              renderTreeNode(
                bookmarkedWorkflowsTree,
                WorkflowTreeType.Bookmarks,
              )
            "
            :selection-keys="selectionKeys"
          >
            <template #node="{ node }">
              <WorkflowTreeLeaf :node="node" />
            </template>
          </TreeExplorer>
        </div>
        <div class="comfyui-workflows-browse">
          <TextDivider
            :text="t('sideToolbar.workflowTab.workflowTreeType.browse')"
            type="dashed"
            class="ml-2"
          />
          <TreeExplorer
            v-if="filteredPersistedWorkflows.length > 0"
            v-model:expanded-keys="expandedKeys"
            :root="renderTreeNode(workflowsTree, WorkflowTreeType.Browse)"
            :selection-keys="selectionKeys"
          >
            <template #node="{ node }">
              <WorkflowTreeLeaf :node="node" />
            </template>
          </TreeExplorer>
          <slot v-else name="empty-state">
            <NoResultsPlaceholder
              icon="icon-[lucide--folder]"
              :title="$t('g.empty')"
              :message="$t('g.noWorkflowsFound')"
            />
          </slot>
        </div>
      </div>
      <div v-else class="comfyui-workflows-search-panel">
        <TreeExplorer
          v-model:expanded-keys="expandedKeys"
          :root="renderTreeNode(filteredRoot, WorkflowTreeType.Browse)"
        >
          <template #node="{ node }">
            <WorkflowTreeLeaf :node="node" />
          </template>
        </TreeExplorer>
      </div>
    </template>
  </SidebarTabTemplate>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import NoResultsPlaceholder from '@comfyorg/design-system/common/NoResultsPlaceholder'
import TextDivider from '@comfyorg/design-system/common/TextDivider'
import type { MenuItem } from '@comfyorg/design-system/lib/menu/types'
import SidebarTopArea from '@comfyorg/design-system/navigation/SidebarTopArea'
import SearchInput from '@comfyorg/design-system/search-input/SearchInput'
import { cn } from '@comfyorg/tailwind-utils'
import { breakpointsTailwind, useBreakpoints } from '@vueuse/core'
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import TreeExplorer from '@/components/common/TreeExplorer.vue'
import TreeExplorerTreeNode from '@/components/common/TreeExplorerTreeNode.vue'
import SidebarTabTemplate from '@/components/sidebar/tabs/SidebarTabTemplate.vue'
import WorkflowTreeLeaf from '@/components/sidebar/tabs/workflows/WorkflowTreeLeaf.vue'
import { useAppMode } from '@/composables/useAppMode'
import { useErrorHandling } from '@/composables/useErrorHandling'
import { useTreeExpansion } from '@/composables/useTreeExpansion'
import { isCloud } from '@/platform/distribution/types'
import { currentProjectId } from '@/platform/remote/ingest/selectedProject'
import { createTermMatcher } from '@/platform/searchRanking/termSearch'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useSearchQueryTracking } from '@/platform/telemetry/searchQuery/useSearchQueryTracking'
import { useWorkflowService } from '@/platform/workflow/core/services/workflowService'
import { useWorkflowBookmarkStore } from '@/platform/workflow/management/stores/workflowBookmarkStore'
import {
  ComfyWorkflow,
  useWorkflowStore,
} from '@/platform/workflow/management/stores/workflowStore'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import { getProjectWorkflowMeta } from '@/platform/workspace/projects/projectWorkflowRegistry'
import { formatProjectWorkflowError } from '@/platform/workspace/projects/projectWorkflowsApi'
import { useProjectDialogs } from '@/platform/workspace/projects/useProjectDialogs'
import { useProjectPermissions } from '@/platform/workspace/projects/useProjectPermissions'
import { mirrorNameOf } from '@/platform/workspace/projects/workflowCopyApi'
import { useSidebarTabStore } from '@/stores/workspace/sidebarTabStore'
import { useWorkspaceStore } from '@/stores/workspaceStore'
import type { TreeExplorerNode, TreeNode } from '@/types/treeExplorerTypes'
import {
  ensureWorkflowSuffix,
  getFilenameDetails,
  getWorkflowSuffix,
} from '@/utils/formatUtil'
import { buildTree, sortedTree } from '@/utils/treeUtil'
import { isAbortError } from '@/utils/typeGuardUtil'

const { title, filter, searchSubject, dataTestid, hideLeafIcon } = defineProps<{
  title: string
  filter?: (workflow: ComfyWorkflow) => boolean
  searchSubject: string
  dataTestid: string
  hideLeafIcon?: boolean
}>()

const { t } = useI18n()
const { isAppMode } = useAppMode()

const applyFilter = (workflows: ComfyWorkflow[]) =>
  filter ? workflows.filter(filter) : workflows

const settingStore = useSettingStore()
const workflowTabsPosition = computed(() =>
  settingStore.get('Comfy.Workflow.WorkflowTabsPosition'),
)

const searchBoxRef = ref()

const searchQuery = ref('')
const isSearching = computed(() => searchQuery.value.trim().length > 0)
const filteredWorkflows = computed(() => {
  const matches = createTermMatcher(searchQuery.value)
  if (!matches) return []
  return applyFilter(workflowStore.workflows).filter((workflow) =>
    matches([workflow.path]),
  )
})
useSearchQueryTracking('apps', searchQuery, filteredWorkflows)
const filteredRoot = computed<TreeNode<ComfyWorkflow>>(() => {
  return buildWorkflowTree(filteredWorkflows.value)
})
const handleSearch = async (query: string) => {
  if (query.trim().length === 0) return
  await nextTick()
  expandNode(filteredRoot.value)
}

const workflowStore = useWorkflowStore()
const workflowService = useWorkflowService()
const workspaceStore = useWorkspaceStore()
const sidebarTabStore = useSidebarTabStore()
const isMobile = useBreakpoints(breakpointsTailwind).smaller('md')
const { toastErrorHandler } = useErrorHandling()
const expandedKeys = ref<Record<string, boolean>>({})
const { expandNode, toggleNodeOnEvent } = useTreeExpansion(expandedKeys)
watch(isSearching, (searching) => {
  if (!searching) expandedKeys.value = {}
})
const dummyExpandedKeys = ref<Record<string, boolean>>({})

const handleCloseWorkflow = async (workflow?: ComfyWorkflow) => {
  if (workflow) {
    await workflowService.closeWorkflows([workflow], {
      warnIfUnsaved: !workspaceStore.shiftDown,
      initiator: 'user',
    })
  }
}

enum WorkflowTreeType {
  Open = 'Open',
  Bookmarks = 'Bookmarks',
  Browse = 'Browse',
}

const buildWorkflowTree = (workflows: ComfyWorkflow[]) => {
  return buildTree(workflows, (workflow: ComfyWorkflow) =>
    workflow.key.split('/'),
  )
}

const filteredPersistedWorkflows = computed(() =>
  applyFilter(workflowStore.persistedWorkflows),
)
const filteredBookmarkedWorkflows = computed(() =>
  applyFilter(workflowStore.bookmarkedWorkflows),
)

const workflowsTree = computed(() =>
  sortedTree(buildWorkflowTree(filteredPersistedWorkflows.value), {
    groupLeaf: true,
  }),
)
// Bookmarked workflows tree is flat.
const bookmarkedWorkflowsTree = computed(() =>
  buildTree(filteredBookmarkedWorkflows.value, (workflow) => [workflow.key]),
)
// Open workflows tree is flat.
const openWorkflowsTree = computed(() =>
  buildTree(applyFilter(workflowStore.openWorkflows), (workflow) => [
    workflow.key,
  ]),
)

function renamedWorkflowPath(
  workflow: ComfyWorkflow,
  type: WorkflowTreeType,
  newName: string,
) {
  const fileName = ensureWorkflowSuffix(
    newName,
    getWorkflowSuffix(workflow.suffix),
  )
  if (type === WorkflowTreeType.Browse) {
    return `${workflow.directory}/${fileName}`
  }
  return ComfyWorkflow.basePath + fileName
}

function workflowContextMenuItems(workflow: ComfyWorkflow): MenuItem[] {
  const duplicate: MenuItem = {
    label: t('g.duplicate'),
    icon: 'icon-[lucide--file-output]',
    visible: () => canDuplicateWorkflow(workflow),
    command: () =>
      workflowService.duplicateWorkflow(workflow, { initiator: 'user' }),
  }
  if (isAppMode.value) return [duplicate]

  const insert: MenuItem = {
    label: t('g.insert'),
    icon: 'icon-[lucide--file-output]',
    command: () => workflowService.insertWorkflow(workflow),
  }
  const copyToProject = copyToProjectItem(workflow)
  return copyToProject
    ? [insert, duplicate, copyToProject]
    : [insert, duplicate]
}

const projectsStore = useProjectsStore()
const { canWriteWorkflow, canDuplicateWorkflow } = useProjectPermissions()
const { showCopyToProjectDialog } = useProjectDialogs()

function copyToProjectItem(workflow: ComfyWorkflow): MenuItem | undefined {
  if (!isCloud || !projectsStore.available) return undefined
  if (workflow.isTemporary || !workflow.isPersisted || workflow.isModified)
    return undefined
  const projectMeta = getProjectWorkflowMeta(workflow.instanceId)
  const mirrorName = mirrorNameOf(workflow.key)
  if (!projectMeta && !mirrorName) return undefined
  const workflowName = workflow.filename
  return {
    label: t('projects.copy.menuItem'),
    icon: 'icon-[lucide--folder-input]',
    command: () =>
      projectMeta
        ? showCopyToProjectDialog(workflowName, mirrorName ?? workflowName, {
            id: projectMeta.id,
            latestVersion: projectMeta.latestVersion,
          })
        : showCopyToProjectDialog(workflowName, mirrorName!),
  }
}

function workflowLeafActions(
  workflow: ComfyWorkflow,
  type: WorkflowTreeType,
): Partial<TreeExplorerNode<ComfyWorkflow>> {
  const actions: Partial<TreeExplorerNode<ComfyWorkflow>> = {
    contextMenuItems: () => workflowContextMenuItems(workflow),
    draggable: true,
  }
  if (canWriteWorkflow(workflow)) {
    actions.handleRename = async (newName: string) => {
      await workflowService.renameWorkflow(
        workflow,
        renamedWorkflowPath(workflow, type, newName),
      )
    }
    if (!workflow.isTemporary) {
      actions.handleDelete = async () => {
        await workflowService.deleteWorkflow(workflow)
      }
    }
  }
  return actions
}

const closeSidebarOnMobile = (originatingTabId: string | null) => {
  if (
    isMobile.value &&
    sidebarTabStore.activeSidebarTabId === originatingTabId
  ) {
    sidebarTabStore.activeSidebarTabId = null
  }
}

const openSidebarWorkflow = async (
  workflow: ComfyWorkflow,
  type: WorkflowTreeType,
) => {
  const originatingTabId = sidebarTabStore.activeSidebarTabId
  const projectMeta = getProjectWorkflowMeta(workflow.instanceId)
  if (!projectMeta) {
    const opened = await workflowService.openWorkflow(workflow, {
      initiator: 'user',
    })
    if (opened) closeSidebarOnMobile(originatingTabId)
    return
  }
  const isAlreadyOpen =
    type === WorkflowTreeType.Open ||
    workflowStore.isOpen(workflow) ||
    workflowStore.openWorkflows.some((open) => open.path === workflow.path)
  const expectedProjectId = isAlreadyOpen
    ? currentProjectId()
    : projectMeta.projectId
  try {
    const opened = await workflowService.openWorkflow(workflow, {
      initiator: 'user',
      isCurrent: () => currentProjectId() === expectedProjectId,
    })
    if (opened) closeSidebarOnMobile(originatingTabId)
  } catch (error) {
    if (!isAbortError(error)) {
      toastErrorHandler(formatProjectWorkflowError(error))
    }
  }
}

const renderTreeNode = (
  node: TreeNode<ComfyWorkflow>,
  type: WorkflowTreeType,
): TreeExplorerNode<ComfyWorkflow> => {
  const workflow = node.data

  async function handleClick(
    this: TreeExplorerNode<ComfyWorkflow>,
    e: MouseEvent,
  ) {
    if (this.leaf && workflow) {
      await openSidebarWorkflow(workflow, type)
    } else {
      toggleNodeOnEvent(e, this)
    }
  }

  return {
    key: node.key,
    label: node.leaf ? getFilenameDetails(node.label).filename : node.label,
    children: node.children?.map((child) => renderTreeNode(child, type)),
    data: workflow,
    handleClick,
    icon: node.leaf && hideLeafIcon ? 'hidden' : undefined,
    leaf: node.leaf,
    ...(node.leaf && workflow ? workflowLeafActions(workflow, type) : {}),
  }
}

const selectionKeys = computed(() => ({
  [`root/${workflowStore.activeWorkflow?.key}`]: true,
}))

const workflowBookmarkStore = useWorkflowBookmarkStore()
onMounted(async () => {
  searchBoxRef.value?.focus()
  if (isCloud) void projectsStore.load()
  await workflowBookmarkStore.loadBookmarks()
})
</script>
