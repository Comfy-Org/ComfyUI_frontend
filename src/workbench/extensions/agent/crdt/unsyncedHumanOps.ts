import { safeSessionStorage } from "@/base/storage/safeStorage";

const STORAGE_KEY = "Comfy.Agent.UnsyncedHumanOps";

let unsyncedAtLoad: Set<string> | null = null;
const unsyncedByRecorder = new Map<string, ReadonlySet<string>>();
const pendingByRecorder = new Map<string, ReadonlySet<string>>();
const pendingCounts = new Map<string, ReadonlyMap<string, number>>();
/** Admission time of each live batch per workflow, oldest first. */
const pendingAdmittedAt = new Map<string, number[]>();

/** How long a pending batch holds an export before it is let through. */
export const PENDING_EXPORT_WAIT_MS = 30_000;

function readStored(): string[] {
  try {
    const parsed: unknown = JSON.parse(
      safeSessionStorage.getItem(STORAGE_KEY) ?? "[]",
    );
    return Array.isArray(parsed)
      ? parsed.filter((id): id is string => typeof id === "string")
      : [];
  } catch {
    return [];
  }
}

function writeStored(ids: readonly string[]): void {
  if (ids.length === 0) safeSessionStorage.removeItem(STORAGE_KEY);
  else safeSessionStorage.setItem(STORAGE_KEY, JSON.stringify(ids));
}

function loadOnce(): Set<string> {
  unsyncedAtLoad ??= new Set(readStored());
  return unsyncedAtLoad;
}

function unsyncedNow(): Set<string> {
  return new Set([
    ...loadOnce(),
    ...[...unsyncedByRecorder.values()].flatMap((ids) => [...ids]),
    ...[...pendingByRecorder.values()].flatMap((ids) => [...ids]),
  ]);
}

function setRecorderWorkflows(
  map: Map<string, ReadonlySet<string>>,
  recorder: string,
  workflowIds: Iterable<string>,
): void {
  const ids = new Set(workflowIds);
  if (ids.size === 0) map.delete(recorder);
  else map.set(recorder, ids);
}

/**
 * Records this recorder's workflows with non-replayable unsynced edits and optional live pending
 * batches. A workflow id repeated in `pendingWorkflowIds` counts one live batch per occurrence.
 */
export function recordUnsyncedHumanOps(
  recorder: string,
  workflowIds: Iterable<string>,
  pendingWorkflowIds?: Iterable<string>,
): void {
  setRecorderWorkflows(unsyncedByRecorder, recorder, workflowIds);
  if (pendingWorkflowIds !== undefined) {
    const counts = new Map<string, number>();
    for (const id of pendingWorkflowIds)
      counts.set(id, (counts.get(id) ?? 0) + 1);
    setRecorderWorkflows(pendingByRecorder, recorder, counts.keys());
    if (counts.size === 0) pendingCounts.delete(recorder);
    else pendingCounts.set(recorder, counts);
  }
  syncAdmissionTimes();
  writeStored([...unsyncedNow()]);
}

/** Settled batches retire the oldest admission; new batches stamp their own, so settling never renews age. */
function syncAdmissionTimes(): void {
  const live = new Map<string, number>();
  for (const counts of pendingCounts.values())
    for (const [id, n] of counts) live.set(id, (live.get(id) ?? 0) + n);
  for (const id of pendingAdmittedAt.keys())
    if (!live.has(id)) pendingAdmittedAt.delete(id);
  const now = Date.now();
  for (const [id, n] of live) {
    const times = pendingAdmittedAt.get(id) ?? [];
    while (times.length > n) times.shift();
    while (times.length < n) times.push(now);
    pendingAdmittedAt.set(id, times);
  }
}

/** Preserves a disposed recorder's warnings for its successor. */
export function releaseUnsyncedHumanOpsRecorder(recorder: string): void {
  const recorded = unsyncedByRecorder.get(recorder);
  const pending = pendingByRecorder.get(recorder);
  if (recorded === undefined && pending === undefined) return;
  for (const workflowId of recorded ?? []) loadOnce().add(workflowId);
  for (const workflowId of pending ?? []) loadOnce().add(workflowId);
  unsyncedByRecorder.delete(recorder);
  pendingByRecorder.delete(recorder);
  pendingCounts.delete(recorder);
  syncAdmissionTimes();
  writeStored([...unsyncedNow()]);
}

/** Whether `workflowId` has a live batch admitted within the export wait limit. */
export function hasPendingHumanOps(workflowId: string): boolean {
  const times = pendingAdmittedAt.get(workflowId);
  if (times === undefined || times.length === 0) return false;
  return Date.now() - times[times.length - 1] < PENDING_EXPORT_WAIT_MS;
}

/** Whether `workflowId`'s canvas holds edits the shared document may lack. */
export function hasUnsyncedHumanOps(workflowId: string): boolean {
  return unsyncedNow().has(workflowId);
}

/** Whether `workflowId` holds unsynced intent outside `heldByRecorder`'s live pending batches. */
export function hasBlockingUnsyncedHumanOps(
  workflowId: string,
  heldByRecorder?: string,
): boolean {
  if (loadOnce().has(workflowId)) return true;
  for (const ids of unsyncedByRecorder.values()) {
    if (ids.has(workflowId)) return true;
  }
  for (const [recorder, ids] of pendingByRecorder) {
    if (recorder !== heldByRecorder && ids.has(workflowId)) return true;
  }
  return false;
}

/** Drops what a page before this one recorded for `workflowId`. */
export function forgetUnsyncedAtLoad(workflowId: string | null): void {
  if (workflowId === null) return;
  if (!loadOnce().delete(workflowId)) return;
  writeStored([...unsyncedNow()]);
}
