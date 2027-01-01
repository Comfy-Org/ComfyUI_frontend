/**
 * V2 Workflow Persistence Composable
 *
 * Key changes from V1:
 * - Uses V2 draft store with per-draft keys
 * - Uses tab state composable for session pointers
 * - Adds 512ms debounce on graph change persistence
 */

import { reportError } from "@comfyorg/telemetry/reportError";
import { tryOnScopeDispose, until, whenever } from "@vueuse/core";
import { debounce, TimeoutError } from "es-toolkit";
import { computed, nextTick, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";

import { useFeatureFlags } from "@/composables/useFeatureFlags";
import { isGraphLoading } from "@/core/graph/graphLoadState";
import { useCurrentUser } from "@/platform/auth/composables/useCurrentUser";
import { isCloud } from "@/platform/distribution/types";
import {
  hydratePreservedQuery,
  mergePreservedQueryIntoQuery,
} from "@/platform/navigation/preservedQueryManager";
import { PRESERVED_QUERY_NAMESPACES } from "@/platform/navigation/preservedQueryNamespaces";
import { LOCAL_HANDOFF_PARAM } from "@/platform/openOnCloud/localHandoffProtocol";
import { refreshRemoteConfig } from "@/platform/remoteConfig/refreshRemoteConfig";
import { useRemoteConfigStore } from "@/platform/remoteConfig/remoteConfigStore";
import { useSettingStore } from "@/platform/settings/settingStore";
import { isCanvasCaptureBlocked } from "@/platform/workflow/core/canvasTrackerOwnership";
import { stringifyWorkflowState } from "@/platform/workflow/core/utils/stringifyWorkflowState";
import { useLinkedWorkflowUrlLoader } from "@/platform/workflow/management/composables/useLinkedWorkflowUrlLoader";
import { useWorkflowService } from "@/platform/workflow/management/services/workflowService";
import {
  ComfyWorkflow,
  useWorkflowStore,
} from "@/platform/workflow/management/stores/workflowStore";
import {
  hydrateDraftPayloads,
  isDraftPayloadStoreReady,
} from "@/platform/workflow/persistence/base/draftPayloadStore";
import { PERSIST_DEBOUNCE_MS } from "@/platform/workflow/persistence/base/draftTypes";
import type { StartupOutcome } from "@/platform/workflow/persistence/base/draftTypes";
import {
  allowNextSignOutDraftCleanup,
  clearAllWorkspaceStorage,
  clearUnscopedAgentStorage,
  clearUnscopedDraftStorage,
  clearV1DraftStorage,
  clearWorkflowRestoreState,
  fenceWorkflowStorageForAuthState,
  isWorkflowStorageTransitioning,
  prepareWorkflowLogoutTransition,
  releaseWorkflowStorageAuthFence,
  registerWorkflowPersistence,
} from "@/platform/workflow/persistence/base/storageIO";
import { createDraftEvictionPolicy } from "@/platform/workflow/persistence/draftEvictionPolicy";
import { showDraftSaveFailedToast } from "@/platform/workflow/persistence/draftSaveFailureToast";
import { lastPersistedDraft } from "@/platform/workflow/persistence/lastPersistedDraft";
import { useWorkflowDraftStoreV2 } from "@/platform/workflow/persistence/stores/workflowDraftStoreV2";
import {
  pendingOrphanPaths,
  preservePendingDraftKeys,
  reconcileRememberedDraftKeys,
  restoreTemporaryWorkflowsFromDrafts,
} from "@/platform/workflow/persistence/workflowRecovery";
import { useSharedWorkflowUrlLoader } from "@/platform/workflow/sharing/composables/useSharedWorkflowUrlLoader";
import { useTemplateUrlLoader } from "@/platform/workflow/templates/composables/useTemplateUrlLoader";
import type { TemplateActivationOptions } from "@/platform/workflow/templates/composables/useTemplateWorkflows";
import {
  applyRecoveryMarks,
  isProjectSwitching,
  isUnrecoveredDraftPath,
} from "@/platform/workspace/projects/projectSwitchState";
import { projectWorkflowDraftKey } from "@/platform/workspace/projects/projectWorkflowRegistry";
import { useTeamWorkspaceStore } from "@/platform/workspace/stores/teamWorkspaceStore";
import { api } from "@/scripts/api";
import { useApp } from "@/scripts/appInstance";
import { useNewUserService } from "@/services/useNewUserService";

import { useWorkflowTabState } from "./useWorkflowTabState";

const PERSIST_RETRY_BACKOFF_MS = 5_000;

async function clearAfterNewUserCheck(clear: () => void): Promise<void> {
  const newUserService = useNewUserService();
  await until(() => newUserService.isNewUser() !== null).toBe(true);
  if (!isDraftPayloadStoreReady()) await hydrateDraftPayloads();
  clear();
}

export function useWorkflowPersistenceV2() {
  const workflowStore = useWorkflowStore();
  const settingStore = useSettingStore();
  const route = useRoute();
  const router = useRouter();
  const sharedWorkflowUrlLoader = useSharedWorkflowUrlLoader();
  const templateUrlLoader = useTemplateUrlLoader();
  const linkedWorkflowUrlLoader = useLinkedWorkflowUrlLoader();
  let openedLinkedWorkflow = false;
  const TEMPLATE_NAMESPACE = PRESERVED_QUERY_NAMESPACES.TEMPLATE;
  const SHARE_NAMESPACE = PRESERVED_QUERY_NAMESPACES.SHARE;
  const LOCAL_HANDOFF_NAMESPACE = PRESERVED_QUERY_NAMESPACES.LOCAL_HANDOFF;
  const { flags } = useFeatureFlags();
  const draftStore = useWorkflowDraftStoreV2();
  draftStore.setAuthSubject(isCloud ? null : undefined);
  const tabState = useWorkflowTabState();
  const { isAuthInitialized, onUserLogout, onUserResolved } = useCurrentUser();
  const teamWorkspaceStore = useTeamWorkspaceStore();
  let stopWorkspaceReadinessWatcher: (() => void) | undefined;
  let resolvedAuthSubject: string | null = null;
  let authTransitionVersion = 0;
  let authTransition = Promise.resolve();

  function stopPendingWorkspaceReadinessWatcher(): void {
    stopWorkspaceReadinessWatcher?.();
    stopWorkspaceReadinessWatcher = undefined;
  }

  const ensureTemplateQueryFromIntent = async () => {
    hydratePreservedQuery(TEMPLATE_NAMESPACE);
    const mergedQuery = mergePreservedQueryIntoQuery(
      TEMPLATE_NAMESPACE,
      route.query,
    );

    if (mergedQuery) {
      await router.replace({ query: mergedQuery });
    }

    return mergedQuery ?? route.query;
  };

  const workflowPersistenceEnabled = computed(() =>
    settingStore.get("Comfy.Workflow.Persist"),
  );

  const lastSavedJsonByPath = ref<Record<string, string>>({});
  const persistenceRetryAfterByPath = new Map<string, number>();
  const reportedPersistenceFailurePaths = new Set<string>();
  let idleRetry: ReturnType<typeof setTimeout> | undefined;
  function cancelIdleRetry() {
    clearTimeout(idleRetry);
    idleRetry = undefined;
  }

  let reclaiming = false;
  let disposed = false;

  watch(workflowPersistenceEnabled, (enabled) => {
    if (!enabled) {
      cancelIdleRetry();
      draftStore.reset();
      lastSavedJsonByPath.value = {};
      persistenceRetryAfterByPath.clear();
      reportedPersistenceFailurePaths.clear();
    }
  });

  function persistenceCacheKey(draftKey: string): string {
    return `${draftStore.getScope()}:${draftKey}`;
  }

  function shouldBackOffPersistence(
    draftKey: string,
    cacheKey: string,
  ): boolean {
    if (isUnrecoveredDraftPath(draftStore.getScope(), draftKey)) {
      return true;
    }
    const retryAfter = persistenceRetryAfterByPath.get(cacheKey);
    return retryAfter !== undefined && Date.now() < retryAfter;
  }

  function recordPersistenceFailure(cacheKey: string, name: string): void {
    persistenceRetryAfterByPath.set(
      cacheKey,
      Date.now() + PERSIST_RETRY_BACKOFF_MS,
    );
    if (reportedPersistenceFailurePaths.has(cacheKey)) return;

    reportedPersistenceFailurePaths.add(cacheKey);
    showDraftSaveFailedToast(name);
  }

  function clearPersistenceFailure(cacheKey: string): void {
    persistenceRetryAfterByPath.delete(cacheKey);
    reportedPersistenceFailurePaths.delete(cacheKey);
  }

  function canvasHoldsCurrentWorkflow(): boolean {
    return !isGraphLoading(useApp().rootGraph) && !isCanvasCaptureBlocked();
  }

  function retryFailedDraft(
    allowIdleRetry: boolean,
    isCurrent: () => boolean,
    draftKey: string,
    cacheKey: string,
    evictionPolicy: ReturnType<typeof createDraftEvictionPolicy>,
  ) {
    if (allowIdleRetry) {
      cancelIdleRetry();
      const armIdleRetry = (delay: number) => {
        idleRetry = setTimeout(() => {
          idleRetry = undefined;
          if (!isCurrent()) return;
          const retryAfter = persistenceRetryAfterByPath.get(cacheKey);
          if (retryAfter !== undefined && Date.now() < retryAfter) {
            // A later refusal pushed the deadline out; retry at the new one.
            armIdleRetry(retryAfter - Date.now());
            return;
          }
          if (canvasHoldsCurrentWorkflow()) persistCurrentWorkflow(false);
        }, delay);
      };
      armIdleRetry(PERSIST_RETRY_BACKOFF_MS);
    }
    if (reclaiming || !allowIdleRetry) return;
    reclaiming = true;
    void draftStore
      .reclaimDraftSpace({
        path: draftKey,
        policy: evictionPolicy,
        isCurrent,
      })
      .then((reclaimed) => {
        if (!reclaimed || !isCurrent() || !canvasHoldsCurrentWorkflow()) return;
        persistenceRetryAfterByPath.delete(cacheKey);
        persistCurrentWorkflow(false);
      })
      .finally(() => {
        reclaiming = false;
      });
  }

  const persistCurrentWorkflow = (allowIdleRetry = true) => {
    if (!workflowPersistenceEnabled.value) return;
    if (isWorkflowStorageTransitioning() || isProjectSwitching()) return;
    const activeWorkflow = workflowStore.activeWorkflow;
    if (!activeWorkflow) return;

    if (activeWorkflow.hasForeignDraft && !activeWorkflow.isModified) return;
    const workflowPath = activeWorkflow.path;
    const draftKey = projectWorkflowDraftKey(activeWorkflow);
    const cacheKey = persistenceCacheKey(draftKey);
    if (shouldBackOffPersistence(draftKey, cacheKey)) return;

    const graph = activeWorkflow.changeTracker.hasPreview
      ? activeWorkflow.activeState
      : useApp().rootGraph.serialize();
    const workflowJson = stringifyWorkflowState(
      graph,
      "persist_current_workflow",
    );
    if (workflowJson === undefined) return;

    if (workflowJson === lastSavedJsonByPath.value[cacheKey]) return;

    const evictionPolicy = createDraftEvictionPolicy(workflowStore);
    const saved = draftStore.saveDraft(
      draftKey,
      workflowJson,
      { name: activeWorkflow.key, isTemporary: activeWorkflow.isTemporary },
      {
        baseContent: activeWorkflow.originalContent,
        minUpdatedAt: activeWorkflow.lastModified,
        evictionPolicy,
      },
    );

    if (!saved) {
      recordPersistenceFailure(cacheKey, activeWorkflow.key);
      const transitionVersion = authTransitionVersion;
      const isCurrent = () =>
        !disposed &&
        authTransitionVersion === transitionVersion &&
        workflowStore.activeWorkflow === activeWorkflow &&
        workflowStore.getWorkflowByPath(workflowPath) === activeWorkflow &&
        activeWorkflow.path === workflowPath &&
        persistenceCacheKey(projectWorkflowDraftKey(activeWorkflow)) ===
          cacheKey;
      retryFailedDraft(
        allowIdleRetry,
        isCurrent,
        draftKey,
        cacheKey,
        evictionPolicy,
      );
      return;
    }

    activeWorkflow.hasForeignDraft = false;
    cancelIdleRetry();
    clearPersistenceFailure(cacheKey);
    tabState.setActivePath(workflowPath);

    lastSavedJsonByPath.value[cacheKey] = workflowJson;

    if (!activeWorkflow.isTemporary && !activeWorkflow.isModified) {
      draftStore.removeDraft(draftKey);
      return;
    }
    lastPersistedDraft.set(activeWorkflow.changeTracker, workflowJson);
  };

  // Debounced version for graphChanged events
  const debouncedPersist = debounce(
    () => persistCurrentWorkflow(),
    PERSIST_DEBOUNCE_MS,
  );

  function flushPendingPersistence() {
    debouncedPersist.flush();
  }

  const unregisterPersistence = registerWorkflowPersistence({
    flush: flushPendingPersistence,
    cancel: () => {
      cancelIdleRetry();
      debouncedPersist.cancel();
    },
    resumeAfterAbort: persistCurrentWorkflow,
  });
  window.addEventListener("pagehide", flushPendingPersistence);

  const isWorkspaceInitConcluded = () =>
    (teamWorkspaceStore.initState === "ready" &&
      teamWorkspaceStore.activeWorkspaceId !== null) ||
    teamWorkspaceStore.initState === "error";

  function resumePersistenceWhenWorkspaceIsReady(): void {
    stopPendingWorkspaceReadinessWatcher();
    if (isWorkspaceInitConcluded()) {
      releaseWorkflowStorageAuthFence();
      return;
    }

    stopWorkspaceReadinessWatcher = whenever(
      isWorkspaceInitConcluded,
      () => {
        stopWorkspaceReadinessWatcher = undefined;
        releaseWorkflowStorageAuthFence();
      },
      { once: true },
    );
  }

  void hydrateDraftPayloads();

  async function waitForRestoreIdentity(): Promise<() => boolean> {
    if (!isDraftPayloadStoreReady()) await hydrateDraftPayloads();
    if (isCloud && !isAuthInitialized.value)
      await until(isAuthInitialized).toBe(true);
    const restoreVersion = authTransitionVersion;
    if (isCloud) await authTransition;
    return () => !disposed && restoreVersion === authTransitionVersion;
  }

  async function waitForWorkspaceInitialization(): Promise<void> {
    if (isWorkspaceInitConcluded()) return;
    await until(isWorkspaceInitConcluded).toBe(true);
  }

  if (!isCloud) void clearAfterNewUserCheck(clearV1DraftStorage);

  onUserLogout(() => {
    if (!isCloud) return;
    authTransitionVersion++;
    resolvedAuthSubject = null;
    draftStore.setAuthSubject(null);
    stopPendingWorkspaceReadinessWatcher();
    fenceWorkflowStorageForAuthState();
    void clearAllWorkspaceStorage();
  });
  onUserResolved((user) => {
    if (!isCloud) return;
    allowNextSignOutDraftCleanup();
    void clearAfterNewUserCheck(clearUnscopedDraftStorage);
    clearUnscopedAgentStorage();
    stopPendingWorkspaceReadinessWatcher();
    const previousSubject = resolvedAuthSubject;
    resolvedAuthSubject = user.id;

    if (!previousSubject || previousSubject === user.id) {
      draftStore.setAuthSubject(user.id);
      resumePersistenceWhenWorkspaceIsReady();
      return;
    }

    const transitionVersion = ++authTransitionVersion;

    const accountSwitchFence = prepareWorkflowLogoutTransition();
    clearWorkflowRestoreState();
    authTransition = authTransition
      .then(async () => {
        try {
          if (transitionVersion !== authTransitionVersion) return;
          workflowStore.activeWorkflow = null;
          await useWorkflowService().loadBlankWorkflow();
          if (transitionVersion !== authTransitionVersion) return;
          draftStore.setAuthSubject(user.id);
          await waitForWorkspaceInitialization();
          if (transitionVersion !== authTransitionVersion) return;
          accountSwitchFence.release();
          releaseWorkflowStorageAuthFence();
          await draftStore.loadPersistedWorkflow({
            fallbackToLatestDraft: true,
          });
        } catch (error) {
          if (transitionVersion === authTransitionVersion) {
            draftStore.setAuthSubject(user.id);
            resumePersistenceWhenWorkspaceIsReady();
          }
          throw error;
        } finally {
          accountSwitchFence.release();
        }
      })
      .catch((error: unknown) => {
        console.error("Error switching workflow persistence identity", error);
      });
  });

  const LATEST_SAVED_ATTEMPTS = 3;
  const LATEST_SAVED_CONFIG_TIMEOUT_MS = 5_000;

  /**
   * The gate's authenticated `/features` read carries no workspace, so a
   * per-workspace flag is only trustworthy after the workspace is initialized
   * and the config is read again. An optional restore must not block the
   * editor, so a slow answer counts as disabled.
   */
  async function latestSavedEnabledForWorkspace(): Promise<boolean> {
    const remoteConfigStore = useRemoteConfigStore();
    const resolveWorkspaceAnswer = async () => {
      await waitForWorkspaceInitialization();
      if (remoteConfigStore.authenticatedLoadState === "loading") {
        await until(
          () => remoteConfigStore.authenticatedLoadState !== "loading",
        ).toBe(true);
      }
      const startupConfig = remoteConfigStore.config;
      await refreshRemoteConfig();
      // A newer refresh (cloudRemoteConfig's debounced one) can supersede ours
      // and publish the answer instead; a failed load never replaces the config.
      await until(
        () =>
          remoteConfigStore.config !== startupConfig ||
          remoteConfigStore.authenticatedLoadState === "error",
      ).toBe(true);
      return (
        remoteConfigStore.isAuthenticatedConfigLoaded &&
        flags.openLatestSavedWorkflowEnabled
      );
    };
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        resolveWorkspaceAnswer(),
        new Promise<boolean>((resolve) => {
          timeoutId = setTimeout(
            () => resolve(false),
            LATEST_SAVED_CONFIG_TIMEOUT_MS,
          );
        }),
      ]);
    } finally {
      clearTimeout(timeoutId);
    }
  }

  async function openLatestSavedWorkflow(
    isCurrent: () => boolean,
  ): Promise<boolean> {
    if (!isCloud) return false;
    const candidates = workflowStore.persistedWorkflows
      .filter((workflow) => workflow.path.toLowerCase().endsWith(".json"))
      .sort((a, b) => b.lastModified - a.lastModified)
      .slice(0, LATEST_SAVED_ATTEMPTS);
    if (candidates.length === 0) return false;
    if (useNewUserService().isNewUser() === true) return false;
    if (!(await latestSavedEnabledForWorkspace())) return false;
    return openSavedCandidates(candidates, isCurrent);
  }

  async function openSavedCandidates(
    candidates: typeof workflowStore.persistedWorkflows,
    isCurrent: () => boolean,
  ): Promise<boolean> {
    const deadline = performance.now() + 5_000;
    for (const candidate of candidates) {
      if (!isCurrent()) return false;
      try {
        const contentTimeoutMs = deadline - performance.now();
        if (contentTimeoutMs <= 0) return false;
        if (
          await useWorkflowService().openWorkflow(candidate, {
            isCurrent,
            contentTimeoutMs,
          })
        )
          return true;
      } catch (error) {
        if (!isCurrent() || error instanceof TimeoutError) return false;
        reportError(error, {
          surface: "graph",
          errorType: "failure_opening_latest_saved_workflow",
          level: "warning",
        });
      }
    }
    return false;
  }

  async function restoreSessionWorkflow(isCurrent: () => boolean) {
    const sessionPath = tabState.getActivePath();

    if (
      sessionPath &&
      (await draftStore.loadPersistedWorkflow({
        preferredPath: sessionPath,
        isCurrent,
      }))
    )
      return true;

    if (!isCurrent()) return false;
    if (sessionPath) {
      const saved = workflowStore.getWorkflowByPath(sessionPath);
      if (
        saved &&
        (await useWorkflowService().openWorkflow(saved, { isCurrent }))
      )
        return true;
    }

    return false;
  }

  const loadPreviousWorkflowFromStorage = async (
    isCurrent: () => boolean,
    { allowLatestSaved = false }: { allowLatestSaved?: boolean } = {},
  ) => {
    if (await restoreSessionWorkflow(isCurrent)) return true;
    if (!isCurrent()) return false;

    if (
      await draftStore.loadPersistedWorkflow({
        fallbackToLatestDraft: true,
        isCurrent,
      })
    )
      return true;

    if (!allowLatestSaved || !isCurrent()) return false;
    return await openLatestSavedWorkflow(isCurrent);
  };

  /**
   * The blank canvas startup opens for itself is not the user's work, but the
   * active-workflow watcher has already saved it. Drop the draft and the
   * pointer to it, or the next boot restores it and reports `restored`.
   */
  const discardStartupBlankDraft = () => {
    const blank = workflowStore.activeWorkflow;
    if (!blank?.isTemporary || blank.isModified) return;

    debouncedPersist.cancel();
    if (!isUnrecoveredDraftPath(draftStore.getScope(), blank.path)) {
      draftStore.removeDraft(blank.path);
    }
    delete lastSavedJsonByPath.value[persistenceCacheKey(blank.path)];
    tabState.clearActivePathPointer();
  };

  const hasPreservedIntent = (namespace: string, key: string) => {
    if (typeof route.query[key] === "string") return true;
    hydratePreservedQuery(namespace);
    const merged = mergePreservedQueryIntoQuery(namespace, route.query);
    return typeof merged?.[key] === "string";
  };

  const hasSharedWorkflowIntent = () =>
    hasPreservedIntent(SHARE_NAMESPACE, "share");

  const hasTemplateUrlIntent = () =>
    hasPreservedIntent(TEMPLATE_NAMESPACE, "template");

  const hasLocalHandoffIntent = () =>
    flags.openOnCloudEnabled &&
    hasPreservedIntent(LOCAL_HANDOFF_NAMESPACE, LOCAL_HANDOFF_PARAM);

  const hasAssetWorkflowIntent = () =>
    hasPreservedIntent(PRESERVED_QUERY_NAMESPACES.ASSET, "asset");

  const hasScopeSwitchIntent = () =>
    hasPreservedIntent(PRESERVED_QUERY_NAMESPACES.PROJECT, "project") ||
    hasPreservedIntent(PRESERVED_QUERY_NAMESPACES.WORKSPACE, "workspace") ||
    hasPreservedIntent(PRESERVED_QUERY_NAMESPACES.DEPLOYMENT, "deployment");

  const hasWorkflowOpeningIntent = (workflowLinkPending: boolean) =>
    workflowLinkPending ||
    hasSharedWorkflowIntent() ||
    hasTemplateUrlIntent() ||
    hasLocalHandoffIntent() ||
    hasAssetWorkflowIntent() ||
    hasScopeSwitchIntent();

  const resolveStartupOutcome = async (
    workflowLinkPending = false,
  ): Promise<StartupOutcome> => {
    if (settingStore.get("Comfy.TutorialCompleted")) {
      await useApp().loadGraphData();
      return "restored";
    }

    await useWorkflowService().loadBlankWorkflow();
    await nextTick();
    discardStartupBlankDraft();
    return workflowLinkPending ||
      hasSharedWorkflowIntent() ||
      hasTemplateUrlIntent() ||
      hasLocalHandoffIntent()
      ? "url-intent"
      : "fresh";
  };

  const getRestorableTabState = () => {
    const storedTabState = tabState.getOpenPaths();
    const paths = storedTabState?.paths ?? [];
    const activeIndex = storedTabState?.activeIndex ?? -1;

    if (paths.length === 0 || activeIndex < 0 || activeIndex >= paths.length) {
      return null;
    }

    return { paths, activeIndex };
  };

  const initializeWorkflow = async (): Promise<StartupOutcome> => {
    const linkedWorkflow =
      await linkedWorkflowUrlLoader.openLinkedWorkflowFromUrl();
    const workflowLinkPending = linkedWorkflow === "pending";
    openedLinkedWorkflow = linkedWorkflow === "opened";
    if (openedLinkedWorkflow) return "restored";

    if (!workflowPersistenceEnabled.value) {
      return await resolveStartupOutcome(workflowLinkPending);
    }

    const isRestoreCurrent = await waitForRestoreIdentity();

    try {
      if (getRestorableTabState()) {
        return "restored";
      }

      await workflowStore.loadWorkflows();
      if (!isRestoreCurrent()) return "restored";
      const restored = await loadPreviousWorkflowFromStorage(isRestoreCurrent, {
        allowLatestSaved: !hasWorkflowOpeningIntent(workflowLinkPending),
      });
      if (!isRestoreCurrent()) return "restored";
      return restored
        ? "restored"
        : await resolveStartupOutcome(workflowLinkPending);
    } catch (err) {
      if (!isRestoreCurrent()) return "restored";
      console.error("Error loading previous workflow", err);
      return await resolveStartupOutcome(workflowLinkPending);
    }
  };

  const loadTemplateFromUrlIfPresent = async (
    deferCleanup = false,
    activation?: TemplateActivationOptions,
  ) => {
    const query = await ensureTemplateQueryFromIntent();
    const hasTemplateUrl = query.template && typeof query.template === "string";

    return hasTemplateUrl
      ? await templateUrlLoader.loadTemplateFromUrl(deferCleanup, activation)
      : undefined;
  };

  const loadSharedWorkflowFromUrlIfPresent = async () => {
    return await sharedWorkflowUrlLoader.loadSharedWorkflowFromUrl();
  };

  // Setup watchers
  watch(
    () => workflowStore.activeWorkflow?.key,
    (activeWorkflowKey) => {
      if (!activeWorkflowKey) return;
      // Flush any pending persistence from the previous workflow
      debouncedPersist.flush();
      // Persist the new workflow immediately
      persistCurrentWorkflow();
    },
  );

  // Debounced persistence on graph changes
  api.addEventListener("graphChanged", debouncedPersist);

  // Clean up event listener when component unmounts
  tryOnScopeDispose(() => {
    disposed = true;
    cancelIdleRetry();
    api.removeEventListener("graphChanged", debouncedPersist);
    window.removeEventListener("pagehide", flushPendingPersistence);
    unregisterPersistence();
    debouncedPersist.cancel();
    stopPendingWorkspaceReadinessWatcher();
  });

  // Restore workflow tabs states
  const openWorkflows = computed(() => workflowStore.openWorkflows);
  const activeWorkflow = computed(() => workflowStore.activeWorkflow);
  const restoreState = computed<{ paths: string[]; activeIndex: number }>(
    () => {
      const active = getActiveWorkflow();
      if (!active) return { paths: [], activeIndex: -1 };
      const paths = openWorkflows.value
        .map((workflow) => workflow.path)
        .filter(
          (path): path is string =>
            typeof path === "string" && path.startsWith(ComfyWorkflow.basePath),
        );
      const activeIndex = paths.indexOf(active.path);

      return { paths, activeIndex };
    },
  );

  function getActiveWorkflow(): ComfyWorkflow | null {
    return activeWorkflow.value;
  }

  // Track whether tab state has been properly restored to avoid
  // overwriting with stale data during initialization
  let tabStateRestored = false;

  watch(restoreState, ({ paths, activeIndex }) => {
    if (
      workflowPersistenceEnabled.value &&
      tabStateRestored &&
      !isProjectSwitching()
    ) {
      const preservedDraftKeys = preservePendingDraftKeys(
        paths,
        tabState.getOpenPathDraftKeys(),
      );
      tabState.setOpenPaths(paths, activeIndex, preservedDraftKeys);
    }
  });

  /**
   * Restores saved workflow tabs after initializeWorkflow skips the single-workflow fallback.
   * GraphCanvas must call this during startup when workflow persistence is enabled.
   */
  const restoreWorkflowTabsState = async () => {
    try {
      await restoreSavedTabs();
    } finally {
      workflowStore.markTabsRestored();
    }
  };

  function reconcileStartupDraftKeys(
    paths: string[],
    activePath: string | undefined,
    storedDraftKeys: Record<string, string> | undefined,
    restoredPaths: ReadonlyMap<string, string>,
    failedPaths: ReadonlySet<string>,
  ): void {
    if (!storedDraftKeys) return;
    const { failedDraftKeys, recoveredDraftKeys } =
      reconcileRememberedDraftKeys(
        { paths, activePath, draftKeys: storedDraftKeys },
        restoredPaths,
        failedPaths,
      );
    applyRecoveryMarks(
      draftStore.getScope(),
      recoveredDraftKeys,
      failedDraftKeys,
    );
  }

  function persistStartupDraftKeys(
    storedDraftKeys: Record<string, string> | undefined,
  ): void {
    if (!storedDraftKeys) return;
    const { paths, activeIndex } = restoreState.value;
    tabState.setOpenPaths(
      paths,
      activeIndex,
      preservePendingDraftKeys(paths, storedDraftKeys),
    );
  }

  const openSurvivingTab = async (isCurrent: () => boolean) => {
    // A failed read of a surviving tab must not abort startup before the
    // default graph and startup links are handled; try the next tab.
    for (const fallback of [...workflowStore.openWorkflows].reverse()) {
      if (!isCurrent()) return;
      try {
        if (await useWorkflowService().openWorkflow(fallback, { isCurrent }))
          break;
      } catch (err) {
        console.error("Error opening surviving workflow tab", err);
      }
    }
  };

  const restoreSavedTabs = async () => {
    if (!workflowPersistenceEnabled.value) {
      tabStateRestored = true;
      return;
    }

    const isRestoreCurrent = await waitForRestoreIdentity();

    try {
      await workflowStore.loadWorkflows();
    } catch (err) {
      console.error("Error loading workflows for tab restore", err);
      await resolveStartupOutcome();
      tabStateRestored = true;
      return;
    }

    const restorableTabState = isRestoreCurrent()
      ? getRestorableTabState()
      : null;
    if (!restorableTabState) {
      tabStateRestored = true;
      return;
    }
    const { paths: storedWorkflows, activeIndex: storedActiveIndex } =
      restorableTabState;
    const storedDraftKeys = tabState.getOpenPathDraftKeys();
    const orphanPaths = pendingOrphanPaths(storedWorkflows, storedDraftKeys);
    const candidatePaths =
      orphanPaths.length > 0
        ? [...storedWorkflows, ...orphanPaths]
        : storedWorkflows;
    const { restoredPaths, failedPaths } =
      restoreTemporaryWorkflowsFromDrafts(candidatePaths);
    reconcileStartupDraftKeys(
      candidatePaths,
      storedWorkflows[storedActiveIndex],
      storedDraftKeys,
      restoredPaths,
      failedPaths,
    );
    const recoveredOrphanPaths = orphanPaths
      .filter((path) => restoredPaths.has(path))
      .map((path) => restoredPaths.get(path) ?? path);

    workflowStore.openWorkflowsInBackground({
      left: storedWorkflows.slice(0, storedActiveIndex),
      right: [
        ...storedWorkflows.slice(storedActiveIndex),
        ...recoveredOrphanPaths,
      ],
    });

    tabStateRestored = true;
    if (openedLinkedWorkflow) return;

    const activePath = storedWorkflows[storedActiveIndex];
    // A confirmed exit can leave a tab path without a durable draft. Prefer a
    // surviving tab so startup does not reuse the lost name for a default graph.
    const activeWorkflow = workflowStore.getWorkflowByPath(activePath);
    if (activeWorkflow) {
      await useWorkflowService().openWorkflow(activeWorkflow);
    } else {
      await openSurvivingTab(isRestoreCurrent);
      if (!isRestoreCurrent()) return;
    }
    persistStartupDraftKeys(storedDraftKeys);
  };

  return {
    initializeWorkflow,
    loadSharedWorkflowFromUrlIfPresent,
    loadTemplateFromUrlIfPresent,
    clearTemplateUrlIntent: templateUrlLoader.clearTemplateUrlIntent,
    restoreWorkflowTabsState,
  };
}
