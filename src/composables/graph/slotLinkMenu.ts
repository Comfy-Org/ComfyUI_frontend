import type {
  LGraph,
  LGraphNode,
  LLink,
} from '@comfyorg/graph-model/entityRegistry'
import { graphScopeOf } from '@comfyorg/graph-model/graphScopeId'
import type { INodeSlot } from '@comfyorg/graph-model/interfaces'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { SlotDirection } from '@comfyorg/graph-model/slotId'
import { groupBy, partition } from 'es-toolkit'
import { truncate } from 'es-toolkit/compat'

import { useToast } from '@/components/ui/toast/toastStore'
import {
  canConnect,
  canHoldName,
  canTakeGetter,
  connectWithHiddenLink,
  getConnectableNames,
  getOutputLabels,
  getSetterCandidateNames,
  getterLabel,
  removeOutputName,
  makeSetter,
} from '@/core/graph/namedOutputs/namedOutputs'
import type {
  NamedSource,
  NameTakeover,
  SlotRef,
  SourceRef,
  TargetRef,
} from '@/core/graph/namedOutputs/namedOutputs'
import { openOutputNameField } from '@/core/graph/namedOutputs/nameField'
import type { NameFieldHost } from '@/core/graph/namedOutputs/nameField'
import {
  connectToOpenInputs,
  getOpenInputs,
} from '@/core/graph/namedOutputs/openInputs'
import { t } from '@/i18n'
import type { LinkEnd } from '@/lib/litegraph/src/canvas/linkGeometry'
import {
  clearLinkSelection,
  deleteSocketLinks,
  getLinkDestinations,
} from '@/lib/litegraph/src/canvas/linkSelection'
import {
  getSlotLinksToHide,
  hideLinks,
  showLinks,
} from '@/lib/litegraph/src/canvas/linkVisibility'
import type { LinkMutationHost } from '@/lib/litegraph/src/canvas/linkVisibility'
import type {
  SlotMenuSections,
  SlotMenuTarget,
} from '@/lib/litegraph/src/canvas/slotMenuSource'
import {
  inputHasLink,
  slotLinkIds,
  slotLinks,
} from '@/lib/litegraph/src/node/slotLinks'
import {
  isSubgraphInputNode,
  isSubgraphOutputNode,
  sourceSlots,
  targetSlots,
} from '@/lib/litegraph/src/subgraph/linkEndNodes'
import type {
  SourceNode,
  TargetNode,
} from '@/lib/litegraph/src/subgraph/linkEndNodes'
import { isSubgraph } from '@/lib/litegraph/src/subgraph/subgraphTypeGuards'
import type { IContextMenuValue } from '@/lib/litegraph/src/types/contextMenu'
import type {
  MenuOption,
  SubMenuOption,
} from '@/renderer/extensions/graphContextMenu/menuOption'

/** Tells the user when taking over a name was refused or disconnected getters whose nodes refused the new source. */
export function reportNameTakeover(takeover: NameTakeover): void {
  if (!takeover.ok) {
    useToast().error(t('g.error'), {
      description: t('namedLinks.takeoverRefused'),
    })
    return
  }
  const { disconnected } = takeover
  if (!disconnected.length) return
  useToast().warning(t('g.warning'), {
    description: t(
      'namedLinks.gettersDisconnected',
      { count: disconnected.length, nodes: disconnected.join(', ') },
      disconnected.length,
    ),
  })
}

function slotLabel(slot: INodeSlot): string {
  return slot.label || slot.localized_name || slot.name
}

function nodeEntry(node: LGraphNode): { label: string; detail: string } {
  return { label: node.title, detail: `#${node.id}` }
}

function plainLabel({ label, detail }: { label: string; detail?: string }) {
  return detail
    ? `${truncate(label, { length: 28, omission: '…' })} ${detail}`
    : label
}

function sourceEntry(node: SourceNode): { label: string; detail?: string } {
  return isSubgraphInputNode(node)
    ? { label: t('selectionToolbox.linkDestinations.subgraphInputs') }
    : nodeEntry(node)
}

function byLabel(a: { label: string }, b: { label: string }): number {
  return a.label.localeCompare(b.label)
}

function namedOutputPicker(
  graph: LGraph,
  input: TargetRef,
  pick: (output: NamedSource) => void,
): SubMenuOption[] {
  const sources = getConnectableNames(graph, input).map((named) => ({
    name: named.label,
    ...sourceEntry(named.node),
    action: () => pick(named),
  }))
  return Object.entries(groupBy(sources, ({ name }) => name))
    .map(([name, [first, ...rest]]): SubMenuOption =>
      rest.length
        ? { label: name, submenu: [first, ...rest].sort(byLabel) }
        : { label: `${name} (${plainLabel(first)})`, action: first.action },
    )
    .sort(byLabel)
}

function targetEntry(node: TargetNode): { label: string; detail?: string } {
  return isSubgraphOutputNode(node)
    ? { label: t('selectionToolbox.linkDestinations.subgraphOutputs') }
    : nodeEntry(node)
}

function targets(graph: LGraph): TargetNode[] {
  return isSubgraph(graph) ? [...graph.nodes, graph.outputNode] : graph.nodes
}

function inputTargetPicker(
  graph: LGraph,
  output: SourceRef,
  pick: (input: TargetRef) => void,
): SubMenuOption[] {
  return targets(graph)
    .filter(canTakeGetter)
    .map((node) => ({
      ...targetEntry(node),
      submenu: targetSlots(node).flatMap((input, slot) =>
        !inputHasLink(graph, node.id, slot) &&
        canConnect(output, { node, slot })
          ? [{ label: slotLabel(input), action: () => pick({ node, slot }) }]
          : [],
      ),
    }))
    .filter(({ submenu }) => submenu.length)
    .sort(byLabel)
}

function getterTargetPicker(
  graph: LGraph,
  output: SourceRef,
  pick: (input: TargetRef, label?: string) => void,
): SubMenuOption[] {
  const labels = getOutputLabels(graph, output)
  if (labels.length < 2) return inputTargetPicker(graph, output, pick)
  return labels
    .map((label) => ({
      label,
      submenu: inputTargetPicker(graph, output, (input) => pick(input, label)),
    }))
    .filter(({ submenu }) => submenu.length)
}

function setterNamePicker(
  graph: LGraph,
  output: SourceRef,
  pick: (holder: NamedSource) => void,
): SubMenuOption[] {
  return getSetterCandidateNames(graph, output)
    .map((holder) => ({
      label: `${holder.label} (${plainLabel(sourceEntry(holder.node))})`,
      action: () => pick(holder),
    }))
    .sort(byLabel)
}

function removeNamePicker(
  graph: LGraph,
  output: SourceRef,
  pick: (named: NamedSource) => void,
): SubMenuOption[] {
  return getOutputLabels(graph, output).map((label) => ({
    label,
    action: () => pick({ ...output, label }),
  }))
}

function picker(
  id:
    | 'connectNamedOutput'
    | 'connectToInput'
    | 'makeSetter'
    | 'removeOutputName'
    | 'goToGetters'
    | 'goToLinkedNode',
  label: string,
  icon: string,
  submenu: SubMenuOption[],
): MenuOption {
  return {
    id,
    label,
    icon,
    hasSubmenu: true,
    submenu,
    disabled: !submenu.length,
  }
}

type SocketRef = { nodeId: NodeId; slot: number; direction: SlotDirection }

/** How a slot's link section frames a node at the far end of the socket's links. */
export interface SlotLinkOptionsHost {
  goTo: (socket: SocketRef, nodeId: NodeId) => void
}

function destinationEntry(end: LinkEnd): { label: string; detail?: string } {
  switch (end.kind) {
    case 'subgraphInputs':
      return { label: t('selectionToolbox.linkDestinations.subgraphInputs') }
    case 'subgraphOutputs':
      return { label: t('selectionToolbox.linkDestinations.subgraphOutputs') }
    case 'node':
      return nodeEntry(end.node)
  }
}

function destinationPicker(
  graph: LGraph,
  links: readonly LLink[],
  slot: SlotMenuTarget,
  goTo: (nodeId: NodeId) => void,
): SubMenuOption[] {
  return getLinkDestinations(graph, links, slot.direction).map((end) => ({
    ...destinationEntry(end),
    action: () => goTo(end.node.id),
  }))
}

function getterPicker(
  graph: LGraph,
  getters: readonly LLink[],
  slot: SlotMenuTarget,
  goTo: (nodeId: NodeId) => void,
): SubMenuOption[] {
  const byName = Object.entries(
    groupBy(getters, (link) => getterLabel(graph, link) ?? ''),
  )
  if (byName.length === 1) return destinationPicker(graph, getters, slot, goTo)
  return byName
    .map(([label, links]) => ({
      label,
      submenu: destinationPicker(graph, links, slot, goTo),
    }))
    .sort(byLabel)
}

function goToOptions(
  graph: LGraph,
  links: readonly LLink[],
  slot: SlotMenuTarget,
  goTo: (nodeId: NodeId) => void,
): MenuOption[] {
  const icon = 'icon-[lucide--locate]'
  const [getters, plain] = partition(
    links,
    (link) => getterLabel(graph, link) !== undefined,
  )
  const options: MenuOption[] = []
  if (getters.length) {
    const submenu = getterPicker(graph, getters, slot, goTo)
    options.push(
      slot.direction === 'input'
        ? {
            id: 'goToSetter',
            label: t('contextMenu.Go to Setter'),
            icon,
            action: submenu[0]?.action,
          }
        : picker('goToGetters', t('contextMenu.Getters'), icon, submenu),
    )
  }
  const destinations = destinationPicker(graph, plain, slot, goTo)
  if (destinations.length === 1)
    options.push({
      id: 'goToLinkedNode',
      label: t('selectionToolbox.linkDestinations.goTo', {
        node: plainLabel(destinations[0]),
      }),
      icon,
      action: destinations[0].action,
    })
  else if (destinations.length)
    options.push(
      picker(
        'goToLinkedNode',
        t('selectionToolbox.linkDestinations.goToLinkedNode'),
        icon,
        destinations,
      ),
    )
  return options
}

function linkOptions(
  host: LinkMutationHost,
  graph: LGraph,
  slot: SlotMenuTarget,
  navigate: SlotLinkOptionsHost['goTo'],
): MenuOption[] {
  const links = slotLinks(graph, slot.node.id, slot.direction, slot.slot)
  if (!links.length) return []
  const socket = {
    nodeId: slot.node.id,
    slot: slot.slot,
    direction: slot.direction,
  }
  const goTo = (nodeId: NodeId) => navigate(socket, nodeId)
  const scope = graphScopeOf(graph)
  const linkIds = () =>
    slotLinkIds(graph, slot.node.id, slot.direction, slot.slot)
  const linksToHide = () => getSlotLinksToHide(scope, slot.direction, linkIds())
  const toHide = linksToHide()
  const showLabel = slot.direction === 'output' ? 'Show Links' : 'Show Link'
  return [
    ...goToOptions(graph, links, slot, goTo),
    toHide
      ? {
          id: 'hideSlotLinks',
          label: toHide.label,
          icon: 'icon-[lucide--eye-off]',
          action: () => {
            const current = linksToHide()
            if (!current) return
            hideLinks(host, scope, current.linkIds)
            clearLinkSelection()
          },
        }
      : {
          id: 'showSlotLinks',
          label: t(`contextMenu.${showLabel}`),
          icon: 'icon-[lucide--eye]',
          action: () => showLinks(host, scope, linkIds()),
        },
    {
      id: 'disconnectSlotLinks',
      label: t('contextMenu.Disconnect Links'),
      icon: 'icon-[lucide--trash-2]',
      action: () => deleteSocketLinks(host, graph, socket),
    },
  ]
}

/** A slot's link section, shared by its action bar and context menus: go to the far ends, show or hide, disconnect, and connect by name. */
export function getSlotLinkOptions(
  host: NameFieldHost,
  graph: LGraph,
  slot: SlotMenuTarget,
  { goTo }: SlotLinkOptionsHost,
): MenuOption[] {
  if (!slotExists(slot)) return []
  return [
    ...linkOptions(host, graph, slot, goTo),
    ...namedLinkOptions(host, graph, slot),
  ]
}

function slotExists({ node, slot, direction }: SlotMenuTarget): boolean {
  const slots = direction === 'input' ? targetSlots(node) : sourceSlots(node)
  return slot >= 0 && slot < slots.length
}

function connectToOpenInputsReportingRefusals(
  host: LinkMutationHost,
  graph: LGraph,
  output: SlotRef,
  label?: string,
): void {
  const { offered, connected } = connectToOpenInputs(host, graph, output, label)
  if (connected < offered)
    useToast().warning(
      t('contextMenu.Connected some open inputs', { connected, offered }),
      { duration: 4000 },
    )
}

function openInputsOptions(
  host: LinkMutationHost,
  graph: LGraph,
  output: SlotRef,
): MenuOption[] {
  const count = getOpenInputs(graph, output).length
  if (!count) return []
  const option = {
    id: 'connectToOpenInputs',
    label: t('contextMenu.Connect to Open Inputs', { count }, count),
    icon: 'icon-[lucide--network]',
  } as const
  const names = getOutputLabels(graph, output)
  if (names.length < 2)
    return [
      {
        ...option,
        action: () => connectToOpenInputsReportingRefusals(host, graph, output),
      },
    ]
  return [
    {
      ...option,
      hasSubmenu: true,
      submenu: names.map((label) => ({
        label,
        action: () =>
          connectToOpenInputsReportingRefusals(host, graph, output, label),
      })),
    },
  ]
}

function namedLinkOptions(
  host: NameFieldHost,
  graph: LGraph,
  slot: SlotMenuTarget,
): MenuOption[] {
  if (slot.direction === 'input') {
    const input = { node: slot.node, slot: slot.slot }
    if (!canTakeGetter(input.node)) return []
    return [
      picker(
        'connectNamedOutput',
        t('contextMenu.Connect to Named Output'),
        'icon-[lucide--link]',
        namedOutputPicker(graph, input, (output) =>
          connectWithHiddenLink(host, graph, output, input, output.label),
        ),
      ),
    ]
  }
  const ref = { node: slot.node, slot: slot.slot }
  if (!canHoldName(ref.node)) return []
  return [
    {
      id: 'nameOutput',
      label: t('contextMenu.Name Output'),
      icon: 'icon-[lucide--tag]',
      action: () => openOutputNameField(host, graph, ref),
    },
    picker(
      'connectToInput',
      t('contextMenu.Connect to Input'),
      'icon-[lucide--cable]',
      getterTargetPicker(graph, ref, (input, label) =>
        connectWithHiddenLink(host, graph, ref, input, label),
      ),
    ),
    ...(isSubgraphInputNode(ref.node)
      ? []
      : openInputsOptions(host, graph, { node: ref.node, slot: ref.slot })),
    picker(
      'makeSetter',
      t('contextMenu.Make Setter'),
      'icon-[lucide--arrow-down-to-dot]',
      setterNamePicker(graph, ref, (holder) =>
        reportNameTakeover(makeSetter(host, graph, holder, ref)),
      ),
    ),
    singleOrPicker(
      picker(
        'removeOutputName',
        t('contextMenu.Remove Name'),
        'icon-[lucide--tag-x]',
        removeNamePicker(graph, ref, (named) =>
          removeOutputName(host, graph, named),
        ),
      ),
    ),
  ]
}

function singleOrPicker(option: MenuOption): MenuOption {
  const entries = option.submenu ?? []
  if (entries.length !== 1) return option
  const { id, label, icon } = option
  return { id, label, icon, action: entries[0].action }
}

function toCanvasMenu(
  options: readonly (Pick<
    MenuOption,
    'label' | 'action' | 'submenu' | 'disabled'
  > & { detail?: string })[],
): IContextMenuValue[] {
  return options.map(({ label = '', detail, action, submenu, disabled }) => {
    const content = plainLabel({ label, detail })
    return submenu
      ? {
          content,
          disabled,
          has_submenu: true,
          submenu: { options: toCanvasMenu(submenu) },
        }
      : {
          content,
          callback:
            action &&
            (() => {
              action()
            }),
        }
  })
}

/** Splits a slot link section around a slot menu's Rename and Remove entries: Disconnect Links stays above them, the newer entries go below. */
export function splitAroundSlotEntries(options: MenuOption[]) {
  const [leading, trailing] = partition(
    options,
    ({ id }) => id === 'disconnectSlotLinks',
  )
  return { leading, trailing }
}

/** The slot link section as classic canvas menu entries. */
export function getSlotLinkCanvasMenu(
  canvas: NameFieldHost,
  graph: LGraph,
  slot: SlotMenuTarget,
  goTo: SlotLinkOptionsHost['goTo'],
): SlotMenuSections {
  const { leading, trailing } = splitAroundSlotEntries(
    getSlotLinkOptions(canvas, graph, slot, { goTo }),
  )
  return { leading: toCanvasMenu(leading), trailing: toCanvasMenu(trailing) }
}
