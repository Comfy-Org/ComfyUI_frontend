import { nodeIn } from '@/platform/extApi/simulacra/readerNodes'
import { nodeReads } from '@/platform/nodeApi/shared/reads'
import { defineCommand } from '@/platform/extApi/tokens'
import type {
  ComfyExtensionContext,
  DocumentReader,
  GroupRecord,
  NodeId,
  NodeMode,
  NodeRecord,
  Unsubscribe
} from '@/platform/extApi/types'
import type { SimulacrumActivate } from '@/platform/extApi/simulacra/activate'

function resolveGroupNodes(
  doc: DocumentReader,
  group: GroupRecord
): readonly NodeRecord[] {
  const result: NodeRecord[] = []
  for (const nodeId of group.nodeIds) {
    const node = nodeIn(doc, nodeId)
    if (node) result.push(node)
  }
  return result
}

function isGroupFullyBypassed(
  doc: DocumentReader,
  group: GroupRecord
): boolean {
  const nodes = resolveGroupNodes(doc, group)
  return nodes.length > 0 && nodes.every((node) => node.mode === 'bypass')
}

function toggleGroupBypass(
  ctx: ComfyExtensionContext,
  doc: DocumentReader,
  group: GroupRecord
): void {
  const nodes = resolveGroupNodes(doc, group)
  if (nodes.length === 0) {
    ctx.ui.notify({
      severity: 'info',
      summary: group.title || 'Empty Group',
      detail: 'No nodes inside this group to toggle.'
    })
    return
  }

  const nextMode: NodeMode = isGroupFullyBypassed(doc, group)
    ? 'always'
    : 'bypass'
  const result = doc.edit((tx) => {
    for (const node of nodes) {
      tx.node(node.id).mode(nextMode)
    }
  })

  if (!result.ok) {
    ctx.ui.notify({
      severity: 'warn',
      summary: 'Group Toggle Failed',
      detail: result.message
    })
    return
  }

  ctx.ui.notify({
    severity: 'info',
    summary: group.title || 'Group',
    detail:
      nextMode === 'bypass'
        ? `Bypassed ${nodes.length} node(s).`
        : `Enabled ${nodes.length} node(s).`
  })
}

function focusGroupOnCanvas(
  ctx: ComfyExtensionContext,
  doc: DocumentReader,
  group: GroupRecord
): void {
  const firstNodeId = group.nodeIds[0]
  if (!firstNodeId) {
    ctx.ui.notify({
      severity: 'info',
      summary: group.title || 'Empty Group',
      detail: 'Cannot center on an empty group with node-only centerOn().'
    })
    return
  }
  doc.select(group.nodeIds)
  nodeReads.centerOn(firstNodeId)
}

function matchesFilter(needle: string, text: string): boolean {
  return needle.length === 0 || text.toLowerCase().includes(needle)
}

function buildNodeRow(doc: DocumentReader, node: NodeRecord): HTMLElement {
  const row = document.createElement('button')
  row.type = 'button'
  row.style.display = 'flex'
  row.style.alignItems = 'center'
  row.style.justifyContent = 'space-between'
  row.style.gap = '6px'
  row.style.width = '100%'
  row.style.padding = '4px 8px'
  row.style.borderRadius = '4px'
  row.style.border = '1px solid transparent'
  row.style.background = 'transparent'
  row.style.color = 'inherit'
  row.style.cursor = 'pointer'
  row.style.textAlign = 'left'
  row.style.fontSize = '12px'

  const title = document.createElement('span')
  title.textContent = node.title || node.type
  title.style.overflow = 'hidden'
  title.style.textOverflow = 'ellipsis'
  title.style.whiteSpace = 'nowrap'
  title.style.opacity = node.mode === 'always' ? '1' : '0.55'

  const state = document.createElement('span')
  state.textContent = node.mode === 'always' ? node.type : node.mode
  state.style.fontSize = '10px'
  state.style.opacity = '0.65'

  row.addEventListener('click', () => {
    doc.select([node.id])
    nodeReads.centerOn(node.id)
  })

  row.append(title, state)
  return row
}

function buildGroupCard(
  ctx: ComfyExtensionContext,
  doc: DocumentReader,
  group: GroupRecord,
  needle: string
): HTMLElement | undefined {
  const memberNodes = resolveGroupNodes(doc, group)
  const groupMatches = matchesFilter(needle, group.title)
  const visibleNodes = groupMatches
    ? memberNodes
    : memberNodes.filter(
        (n) => matchesFilter(needle, n.title) || matchesFilter(needle, n.type)
      )
  if (!groupMatches && visibleNodes.length === 0) return undefined

  const card = document.createElement('div')
  card.style.display = 'flex'
  card.style.flexDirection = 'column'
  card.style.gap = '4px'
  card.style.padding = '8px'
  card.style.borderRadius = '6px'
  card.style.border = '1px solid var(--border, #3f3f46)'

  const header = document.createElement('div')
  header.style.display = 'flex'
  header.style.alignItems = 'center'
  header.style.gap = '6px'

  const swatch = document.createElement('span')
  swatch.style.width = '10px'
  swatch.style.height = '10px'
  swatch.style.borderRadius = '2px'
  swatch.style.flexShrink = '0'
  swatch.style.background = group.color ?? '#64748b'

  const focusBtn = document.createElement('button')
  focusBtn.type = 'button'
  focusBtn.textContent = `${group.title || 'Untitled Group'} (${memberNodes.length})`
  focusBtn.style.flex = '1'
  focusBtn.style.textAlign = 'left'
  focusBtn.style.border = 'none'
  focusBtn.style.background = 'transparent'
  focusBtn.style.color = 'inherit'
  focusBtn.style.fontWeight = '600'
  focusBtn.style.fontSize = '12px'
  focusBtn.style.cursor = 'pointer'
  focusBtn.addEventListener('click', () => focusGroupOnCanvas(ctx, doc, group))

  const bypassed = isGroupFullyBypassed(doc, group)
  const bypassBtn = document.createElement('button')
  bypassBtn.type = 'button'
  bypassBtn.textContent = bypassed ? 'Enable' : 'Bypass'
  bypassBtn.style.fontSize = '11px'
  bypassBtn.style.padding = '2px 6px'
  bypassBtn.style.borderRadius = '4px'
  bypassBtn.style.border = '1px solid var(--border, #3f3f46)'
  bypassBtn.style.background = 'transparent'
  bypassBtn.style.color = 'inherit'
  bypassBtn.style.cursor = 'pointer'
  bypassBtn.addEventListener('click', () => toggleGroupBypass(ctx, doc, group))

  header.append(swatch, focusBtn, bypassBtn)
  card.append(header)

  for (const node of visibleNodes) {
    card.append(buildNodeRow(doc, node))
  }
  return card
}

function buildUngroupedSection(
  doc: DocumentReader,
  groupedIds: ReadonlySet<NodeId>,
  needle: string
): HTMLElement | undefined {
  const ungrouped = doc
    .queryNodes({ scope: 'active' })
    .filter(
      (node) =>
        !groupedIds.has(node.id) &&
        (matchesFilter(needle, node.title) || matchesFilter(needle, node.type))
    )
  if (ungrouped.length === 0) return undefined

  const section = document.createElement('div')
  section.style.display = 'flex'
  section.style.flexDirection = 'column'
  section.style.gap = '4px'
  section.style.padding = '8px'
  section.style.borderRadius = '6px'
  section.style.border = '1px dashed var(--border, #3f3f46)'

  const title = document.createElement('div')
  title.textContent = `Ungrouped Nodes (${ungrouped.length})`
  title.style.fontSize = '11px'
  title.style.fontWeight = '600'
  title.style.opacity = '0.75'
  section.append(title)

  for (const node of ungrouped) {
    section.append(buildNodeRow(doc, node))
  }
  return section
}

function renderOutlineList(
  ctx: ComfyExtensionContext,
  listEl: HTMLElement,
  filterValue: string
): void {
  listEl.replaceChildren()
  const doc = ctx.documents.active()
  if (!doc) {
    const empty = document.createElement('div')
    empty.textContent = 'No active workflow document.'
    empty.style.fontSize = '12px'
    empty.style.opacity = '0.7'
    listEl.append(empty)
    return
  }

  const needle = filterValue.trim().toLowerCase()
  const groups = doc.getGroups()
  const groupedIds = new Set<NodeId>()
  for (const group of groups) {
    for (const id of group.nodeIds) groupedIds.add(id)
    const card = buildGroupCard(ctx, doc, group, needle)
    if (card) listEl.append(card)
  }

  const ungrouped = buildUngroupedSection(doc, groupedIds, needle)
  if (ungrouped) listEl.append(ungrouped)

  if (listEl.childElementCount === 0) {
    const none = document.createElement('div')
    none.textContent = 'No matching groups or nodes.'
    none.style.fontSize = '12px'
    none.style.opacity = '0.7'
    listEl.append(none)
  }
}

function renderNodesMapSidebar(
  ctx: ComfyExtensionContext,
  container: HTMLElement,
  signal: AbortSignal
): void {
  const root = document.createElement('div')
  root.dataset.simulacrumSidebar = 'easyuse-nodes-map-sim'
  root.style.display = 'flex'
  root.style.flexDirection = 'column'
  root.style.gap = '8px'
  root.style.padding = '10px'

  const search = document.createElement('input')
  search.type = 'search'
  search.placeholder = 'Filter groups or nodes...'
  search.style.width = '100%'
  search.style.padding = '6px 8px'
  search.style.borderRadius = '4px'
  search.style.border = '1px solid var(--border, #3f3f46)'
  search.style.background = 'transparent'
  search.style.color = 'inherit'

  const listEl = document.createElement('div')
  listEl.style.display = 'flex'
  listEl.style.flexDirection = 'column'
  listEl.style.gap = '8px'

  const redraw = () => {
    if (signal.aborted) return
    renderOutlineList(ctx, listEl, search.value)
  }

  let stopCommit: Unsubscribe | undefined
  const bindActiveDoc = () => {
    stopCommit?.()
    stopCommit = ctx.documents.active()?.onCommit(() => redraw())
    redraw()
  }

  search.addEventListener('input', redraw)
  root.append(search, listEl)
  container.append(root)

  bindActiveDoc()
  const stopLifecycle = ctx.documents.onLifecycle(({ phase }) => {
    if (phase === 'activate' || phase === 'open' || phase === 'close') {
      bindActiveDoc()
    }
  })

  signal.addEventListener(
    'abort',
    () => {
      stopCommit?.()
      stopLifecycle()
      root.remove()
    },
    { once: true }
  )
}

async function requestFreeVram(ctx: ComfyExtensionContext): Promise<void> {
  try {
    const response = await ctx.backend.fetch('/free', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ unload_models: true, free_memory: true })
    })
    if (response.ok) {
      ctx.ui.notify({
        severity: 'success',
        summary: 'VRAM Freed (EasyUse Sim)',
        detail: 'Requested model unload and cache cleanup via /free.'
      })
      return
    }
    ctx.ui.notify({
      severity: 'warn',
      summary: 'Free VRAM Returned Non-OK Status',
      detail: `Server responded with HTTP ${response.status}.`
    })
  } catch {
    ctx.ui.notify({
      severity: 'info',
      summary: 'Free VRAM Simulated',
      detail: 'Backend /free unavailable; simulated cleanup completed.'
    })
  }
}

const FREE_VRAM_CMD = defineCommand('easyuse.freeVram', {
  label: 'EasyUse: Free VRAM & Unload Models',
  keybinding: 'Alt+Shift+F'
})

/** Simulacrum of ComfyUI-Easy-Use built on Proposal H (`@comfyorg/ext`). */
export const activateEasyUseSimulacrum: SimulacrumActivate = (ctx) => {
  ctx.defs.setTypeColor('PIPE_LINE', '#ec4899')

  ctx.ui.addSidebarTab({
    id: 'easyuse-nodes-map-sim',
    title: 'Nodes Map (Sim)',
    icon: 'pi pi-sitemap',
    render(el, signal) {
      renderNodesMapSidebar(ctx, el, signal)
    }
  })

  ctx.ui.addActionBarButton({
    id: 'easyuse-free-vram-sim',
    icon: 'pi pi-trash',
    label: 'Free VRAM (Sim)',
    tooltip: 'Unload models and free GPU VRAM (EasyUse)',
    run() {
      void requestFreeVram(ctx)
    }
  })

  ctx.commands.register(FREE_VRAM_CMD, () => requestFreeVram(ctx))

  ctx.menus.addAction({
    id: 'easyuse-toggle-group-bypass',
    target: 'group',
    group: 'EasyUse',
    order: 10,
    label(menuCtx) {
      const group = menuCtx.doc
        .getGroups()
        .find((item) => item.id === menuCtx.groupId)
      if (!group) return 'Toggle Group Bypass'
      return isGroupFullyBypassed(menuCtx.doc, group)
        ? 'Enable Group Nodes'
        : 'Bypass Group Nodes'
    },
    when: (menuCtx) => menuCtx.groupId !== undefined,
    run(menuCtx) {
      const group = menuCtx.doc
        .getGroups()
        .find((item) => item.id === menuCtx.groupId)
      if (group) toggleGroupBypass(ctx, menuCtx.doc, group)
    }
  })

  ctx.menus.addAction({
    id: 'easyuse-focus-group',
    target: 'group',
    group: 'EasyUse',
    order: 20,
    label: 'Select & Center Group',
    when: (menuCtx) => menuCtx.groupId !== undefined,
    run(menuCtx) {
      const group = menuCtx.doc
        .getGroups()
        .find((item) => item.id === menuCtx.groupId)
      if (group) focusGroupOnCanvas(ctx, menuCtx.doc, group)
    }
  })
}
