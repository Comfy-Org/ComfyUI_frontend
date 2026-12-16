import type {
  LGraph,
  LGraphNode,
  LLink,
  SerializedLLinkArray,
} from "@comfyorg/graph-model/entityRegistry";
import { useTelemetry } from "@comfyorg/telemetry";
import { useLinkStore } from "@/stores/linkStore";
import { graphScopeOf } from "@comfyorg/graph-model/graphScopeId";
import type { EndpointUpdate } from "@/stores/linkStore";
import { parseLinkId, toLinkId } from "@comfyorg/graph-model/linkId";
import { toNodeId } from "@comfyorg/graph-model/nodeId";
import type { NodeId } from "@comfyorg/graph-model/nodeId";
import cloneDeep from "es-toolkit/compat/cloneDeep";

import type { LinkId } from "@comfyorg/graph-model/linkId";
import type {
  ExportedSubgraph,
  ISerialisedGraph,
  ISerialisedNode,
  SerialisableGraph,
  SerialisableLLink,
} from "@comfyorg/graph-model/serialisation";
import { NodeSlotType } from "@comfyorg/graph-model/globalEnums";

type ConfiguredGraph = (ISerialisedGraph | SerialisableGraph) &
  Partial<Pick<ExportedSubgraph, "inputs" | "outputs" | "reroutes">>;

type ConfiguredLink = SerializedLLinkArray | SerialisableLLink;

export function normalizeConfiguredLink(
  link: ConfiguredLink,
): SerialisableLLink {
  if (!Array.isArray(link)) return link;
  const [id, origin_id, origin_slot, target_id, target_slot, type] = link;
  return { id, origin_id, origin_slot, target_id, target_slot, type };
}

export function remapLinkReferences(
  data: ConfiguredGraph,
  remapped: ReadonlyMap<number, number>,
): void {
  const remap = (id: number) => remapped.get(id) ?? id;
  const nodes = data.nodes ?? [];

  for (const input of nodes.flatMap((node) => node.inputs ?? [])) {
    if (input.link != null) input.link = remap(input.link);
  }

  const linkIdLists = [
    ...nodes.flatMap((node) =>
      (node.outputs ?? []).map((output) => output.links),
    ),
    ...(data.inputs ?? []).map((slot) => slot.linkIds),
    ...(data.outputs ?? []).map((slot) => slot.linkIds),
    ...(data.reroutes ?? []).map((reroute) => reroute.linkIds),
  ];
  for (const ids of linkIdLists) {
    if (ids) ids.splice(0, ids.length, ...new Set(ids.map(remap)));
  }

  for (const extension of data.extra?.linkExtensions ?? []) {
    extension.id = toLinkId(remap(extension.id));
  }

  const presentation = data.extra?.linkPresentation;
  if (!presentation) return;

  for (const [key, value] of Object.entries(presentation)) {
    const linkId = parseLinkId(key);
    if (linkId === undefined) continue;
    const remappedKey = String(remap(linkId));
    if (remappedKey === key) continue;
    presentation[remappedKey] ??= value;
    delete presentation[key];
  }
}

export function normalizeConfiguredTopology<T extends ConfiguredGraph>(
  data: T,
): T {
  if (!data.links?.length) return data;

  const referencedInputLinks = new Set(
    (data.nodes ?? []).flatMap((node) =>
      (node.inputs ?? []).flatMap((input) =>
        input.link == null ? [] : [input.link],
      ),
    ),
  );
  const survivorIndexByTarget = new Map<string, number>();
  const survivorByDuplicateId = new Map<number, number>();
  const links: ConfiguredLink[] = [];
  for (const link of data.links) {
    const fields = normalizeConfiguredLink(link);
    const key = `${toNodeId(fields.target_id)}:${fields.target_slot}`;
    const survivorIndex = survivorIndexByTarget.get(key);
    if (survivorIndex === undefined) {
      survivorIndexByTarget.set(key, links.length);
      links.push(link);
      continue;
    }
    const survivor = normalizeConfiguredLink(links[survivorIndex]);
    const isExactDuplicate =
      toNodeId(survivor.origin_id) === toNodeId(fields.origin_id) &&
      survivor.origin_slot === fields.origin_slot;
    let droppedLinkId = fields.id;
    let survivorLinkId = survivor.id;
    if (
      !isExactDuplicate &&
      referencedInputLinks.has(fields.id) &&
      !referencedInputLinks.has(survivor.id)
    ) {
      links[survivorIndex] = link;
      for (const [id, survivorId] of survivorByDuplicateId) {
        if (survivorId === survivor.id)
          survivorByDuplicateId.set(id, fields.id);
      }
      survivorByDuplicateId.set(survivor.id, fields.id);
      droppedLinkId = survivor.id;
      survivorLinkId = fields.id;
    } else {
      survivorByDuplicateId.set(fields.id, survivor.id);
    }
    if (!isExactDuplicate) {
      const targetNodeId = toNodeId(fields.target_id);
      console.warn("Dropping competing link to an occupied input", {
        droppedLinkId,
        survivorLinkId,
        targetNodeId,
        targetSlot: fields.target_slot,
      });
      useTelemetry()?.trackLinkDedupDrop({
        droppedLinkId,
        survivorLinkId,
        target: `${targetNodeId}:${fields.target_slot}`,
      });
    }
  }
  if (links.length === data.links.length) return data;

  const normalized = Object.assign({}, data, { links });
  const cloned = cloneDeep(normalized);
  const presentation = cloned.extra?.linkPresentation;
  if (presentation) {
    const survivorById = new Map(
      links.map((link) => {
        const fields = normalizeConfiguredLink(link);
        return [fields.id, fields];
      }),
    );
    for (const link of data.links) {
      const fields = normalizeConfiguredLink(link);
      const survivorId = survivorByDuplicateId.get(fields.id);
      if (survivorId === undefined || survivorId === fields.id) continue;
      const survivor = survivorById.get(survivorId);
      if (
        survivor &&
        (toNodeId(fields.origin_id) !== toNodeId(survivor.origin_id) ||
          fields.origin_slot !== survivor.origin_slot)
      )
        delete presentation[fields.id];
    }
  }
  remapLinkReferences(cloned, survivorByDuplicateId);
  return cloned;
}

/**
 * Removes serialized link ids from a node's slots, returning the id each input
 * referenced keyed by input name. Node `configure()` resolves those ids against
 * the destination graph's link map, which may hold unrelated links with the
 * same numeric ids.
 */
export function detachSerializedLinks(
  nodeData: ISerialisedNode,
): Map<string, LinkId> {
  const linkByInputName = new Map<string, LinkId>();
  for (const input of nodeData.inputs ?? []) {
    if (input.link != null)
      linkByInputName.set(input.name, toLinkId(input.link));
    input.link = null;
  }
  for (const output of nodeData.outputs ?? []) output.links = [];
  return linkByInputName;
}

function groupNameOf(inputName: string): string | undefined {
  const separator = inputName ? inputName.lastIndexOf(".") : -1;
  return separator < 1 ? undefined : inputName.slice(0, separator);
}

function isGroupWidgetChildInput(node: LGraphNode, inputName: string): boolean {
  const groupName = groupNameOf(inputName);
  if (groupName === undefined) return false;

  return node.widgets?.some((widget) => widget.name === groupName) ?? false;
}

function isAutogrowGroupInput(node: LGraphNode, inputName: string): boolean {
  const groupName = groupNameOf(inputName);
  if (groupName === undefined) return false;

  const autogrowGroups = node.comfyDynamic?.autogrow;
  return (
    autogrowGroups !== undefined && Object.hasOwn(autogrowGroups, groupName)
  );
}

interface DeferredRejection {
  link: LLink;
  names: string[];
  error: unknown;
}

const deferredRejections = new WeakMap<
  LGraph,
  Map<NodeId, DeferredRejection[]>
>();

function deferRejection(
  graph: LGraph,
  nodeId: NodeId,
  rejection: DeferredRejection,
): void {
  const byNode = deferredRejections.get(graph) ?? new Map();
  byNode.set(nodeId, [...(byNode.get(nodeId) ?? []), rejection]);
  deferredRejections.set(graph, byNode);
}

function reportUnrecoveredRejections(graph: LGraph, node: LGraphNode): void {
  const byNode = deferredRejections.get(graph);
  const rejections = byNode?.get(node.id);
  if (!byNode || !rejections) return;
  byNode.delete(node.id);
  for (const { link, names, error } of rejections) {
    const aligned =
      graph.links.get(link.id) === link &&
      names.includes(node.inputs[link.target_slot]?.name ?? "");
    if (!aligned) console.error("Failed to realign input link slots", error);
  }
}

/** Realigns group-widget child links before their widget values are restored. */
export function realignGroupWidgetChildLinks(
  node: LGraphNode,
  nodeData: Pick<ISerialisedNode, "id" | "inputs">,
): void {
  const { graph } = node;
  if (!graph) return;

  const inputs = nodeData.inputs?.filter(
    (input) => !isAutogrowGroupInput(node, input.name),
  );
  if (!inputs?.some((input) => isGroupWidgetChildInput(node, input.name)))
    return;

  realignInputLinkSlots(graph, [[node.id, { id: nodeData.id, inputs }]], {
    reportRejected: false,
  });
}

interface RealignInputLinkSlotsOptions {
  reportRejected?: boolean;
}

/**
 * Re-points each link's `target_slot` at the configured input with the same
 * name as the serialized input that references it. Replays moved connections
 * because dynamic inputs may grow additional named slots in response.
 *
 * @param graph The graph whose links to realign
 * @param nodesData The final node id paired with the serialized data that
 * configured it
 * @param options.reportRejected Log a rejected move now (default true). When
 * false, the rejection is held and logged by the next reporting pass only if
 * its link is still missing or misplaced then.
 */
export function realignInputLinkSlots(
  graph: LGraph,
  nodesData: Iterable<
    readonly [NodeId, Pick<ISerialisedNode, "id" | "inputs">]
  >,
  { reportRejected = true }: RealignInputLinkSlotsOptions = {},
): void {
  for (const [nodeId, nodeData] of nodesData) {
    const node = graph.getNodeById(nodeId);
    if (!node) continue;

    const referencedNames = new Map<LLink, string[]>();
    for (const input of nodeData.inputs ?? []) {
      if (input.link == null) continue;
      const link = graph.links.get(toLinkId(input.link));
      if (!link || link.target_id !== nodeId) continue;
      const names = referencedNames.get(link) ?? [];
      names.push(input.name);
      referencedNames.set(link, names);
    }

    const skipped = new Set<LLink>();
    let successfulPasses = 0;
    while (successfulPasses < referencedNames.size) {
      const moved: { link: LLink; slot: number }[] = [];
      for (const [link, names] of referencedNames) {
        if (skipped.has(link)) continue;
        const slots = node.inputs.flatMap((input, slot) =>
          names.includes(input.name) ? [slot] : [],
        );
        if (!slots.length) continue;
        const slot = slots.includes(link.target_slot)
          ? link.target_slot
          : slots[0];
        if (link.target_slot !== slot) moved.push({ link, slot });
      }
      if (!moved.length) break;

      const unmatched = [...referencedNames].flatMap(([link, names]) =>
        node.inputs.some((input) => names.includes(input.name)) ? [] : [link],
      );
      const destinationSlots = new Set(moved.map(({ slot }) => slot));
      const removals = unmatched.filter(
        (link) =>
          graph.links.has(link.id) && destinationSlots.has(link.target_slot),
      );

      const updates: EndpointUpdate[] = moved.map(({ link, slot }) => ({
        topology: link._state,
        patch: { targetSlot: slot },
      }));
      const removedConnections = removals.map((link) => ({
        connection: link.resolve(graph),
        link,
      }));
      const result = useLinkStore().updateEndpoints(
        graphScopeOf(graph),
        updates,
        removals.map((link) => link._state),
      );
      if (!result.ok) {
        if (reportRejected)
          console.error("Failed to realign input link slots", result.error);
        else
          for (const { link } of moved)
            deferRejection(graph, nodeId, {
              link,
              names: referencedNames.get(link) ?? [],
              error: result.error,
            });
        const participantIds = new Set([
          ...moved.map(({ link }) => link.id),
          ...removals.map((link) => link.id),
        ]);
        const blocked = moved.filter(({ link, slot }) => {
          const occupant = useLinkStore().getInputSlotLink(
            graphScopeOf(graph),
            link.target_id,
            slot,
          );
          return occupant && !participantIds.has(occupant.id);
        });
        for (const { link } of blocked.length ? blocked : moved) {
          skipped.add(link);
        }
        continue;
      }
      successfulPasses++;

      for (const { connection, link } of removedConnections) {
        link.disconnect(graph);
        graph.incrementVersion();
        if (connection.inputNode && connection.input) {
          try {
            connection.inputNode.onConnectionsChange?.(
              NodeSlotType.INPUT,
              link.target_slot,
              false,
              link,
              connection.input,
            );
          } catch (error) {
            console.error(
              `Failed to notify disconnected link ${link.id}`,
              error,
            );
          }
        }
        if (connection.outputNode && connection.output) {
          try {
            connection.outputNode.onConnectionsChange?.(
              NodeSlotType.OUTPUT,
              link.origin_slot,
              false,
              link,
              connection.output,
            );
          } catch (error) {
            console.error(
              `Failed to notify disconnected link ${link.id}`,
              error,
            );
          }
        }
      }
      for (const { link, slot } of moved) {
        try {
          node.onConnectionsChange?.(
            NodeSlotType.INPUT,
            slot,
            true,
            link,
            node.inputs[slot],
          );
        } catch (error) {
          console.error(`Failed to notify realigned link ${link.id}`, error);
        }
      }
    }
    if (reportRejected) reportUnrecoveredRejections(graph, node);
  }
}
