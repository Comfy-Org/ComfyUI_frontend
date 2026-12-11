import type {
  WorkspaceDeployment,
  WorkspaceDeploymentList
} from '@/platform/workspace/api/workspaceApi'

/**
 * Which developer-platform deployment this browser runs its Cloud jobs on, and
 * the list it may pick from (FE-2434). A deployment keeps one URL while its
 * owner updates it to new Releases, so a pick follows those updates. The pick
 * itself is an HttpOnly cookie ingest sets; the editor learns it from the
 * listing and never reads it.
 */
/** Where the current pick came from (BE-17480). */
export type DeploymentPickSource = 'browser' | 'workspace_default'

interface DeploymentListing {
  deployments: WorkspaceDeployment[]
  pickedDeploymentId: string | null
  /**
   * `browser` when this browser picked for itself (a deployment, or
   * Comfy Cloud); `workspace_default` when it follows the workspace's default
   * deployment; null when there is neither, so it runs on Comfy Cloud.
   */
  pickSource: DeploymentPickSource | null
  /** The workspace's default deployment an owner set, or null. */
  defaultDeploymentId: string | null
  gonePickedDeploymentId: string | null
  /**
   * The server will not run on Comfy Cloud for this browser's pick in the
   * selected project, so a run needs a new pick first.
   */
  pickRequired: boolean
  /**
   * The workspace's default deployment, when it is gone; then
   * `defaultDeploymentId` is null. Said on every listing until an owner
   * sets or clears the default.
   */
  goneDefaultDeploymentId: string | null
  buildsVisible: boolean
}

/**
 * A reload of the listing does not change the state until it answers: the
 * last listing stays on screen (or the switcher stays hidden) meanwhile, so
 * reopening the popover never flashes "Comfy Cloud" or no default. A listing
 * that lands while a switch is in flight updates what is shown but does not
 * end the switch, so a second pick cannot go out before the first answers.
 */
export type DeploymentPickState =
  /** Nothing has answered yet; the switcher is not shown. */
  | { phase: 'idle' }
  /**
   * The account is outside the rollout, ingest has no deployment routes,
   * the session cannot pick, or the first listing failed.
   */
  | { phase: 'hidden' }
  | ({ phase: 'ready' } & DeploymentListing)
  /**
   * A pick, a clear or a new default is in flight. A pick or a clear reloads
   * the page on success; a new default reloads it only when this browser has
   * no pick of its own, since only then does it change what this browser
   * runs on.
   */
  | ({ phase: 'switching'; target: string | null } & DeploymentListing)
  | {
      phase: 'switching'
      target: string | null
      previousPhase: 'idle' | 'hidden'
    }

export type DeploymentPickEvent =
  | ({ type: 'loaded' } & DeploymentListing)
  /**
   * A 403 (the account is outside the rollout) or a 404 (ingest without
   * these routes): hidden, whatever was shown before.
   */
  | { type: 'loadRefused' }
  /** Any other failure: keep a listing already shown, else stay hidden. */
  | { type: 'loadFailed' }
  | { type: 'switchStarted'; target: string | null }
  /** The server refused the switch. */
  | { type: 'switchFailed' }
  /**
   * The server took a new workspace default (or its clearing) and this
   * browser does not reload: show it now, whatever the refresh after it
   * answers, and end the switch.
   */
  | { type: 'defaultChanged'; defaultDeploymentId: string | null }
  /** This browser dropped its own pick of the default and now follows it. */
  | { type: 'followedInPlace' }
  /** Another workspace or account: nothing shown belongs to it. */
  | { type: 'workspaceChanged' }

/** The `loaded` event for a listing from GET /api/workspaces/{id}/deployments. */
export function loadedEvent(
  listing: WorkspaceDeploymentList
): DeploymentPickEvent {
  return {
    type: 'loaded',
    deployments: listing.items,
    pickedDeploymentId: listing.picked_deployment_id ?? null,
    pickSource: listing.pick_source ?? null,
    defaultDeploymentId: listing.default_deployment_id ?? null,
    gonePickedDeploymentId: listing.gone_picked_deployment_id ?? null,
    pickRequired: listing.pick_required === true,
    goneDefaultDeploymentId: listing.gone_default_deployment_id ?? null,
    buildsVisible: listing.builds_visible
  }
}

/** The listing fields of a state or a `loaded` event, without the rest. */
function listingOf(source: DeploymentListing): DeploymentListing {
  return {
    deployments: source.deployments,
    pickedDeploymentId: source.pickedDeploymentId,
    pickSource: source.pickSource,
    defaultDeploymentId: source.defaultDeploymentId,
    gonePickedDeploymentId: source.gonePickedDeploymentId,
    pickRequired: source.pickRequired,
    goneDefaultDeploymentId: source.goneDefaultDeploymentId,
    buildsVisible: source.buildsVisible
  }
}

export function reduceDeploymentPick(
  state: DeploymentPickState,
  event: DeploymentPickEvent
): DeploymentPickState {
  switch (event.type) {
    case 'loaded':
      return withListing(state, listingOf(event))
    case 'loadRefused':
      return state.phase === 'switching'
        ? { phase: 'switching', target: state.target, previousPhase: 'hidden' }
        : { phase: 'hidden' }
    case 'loadFailed':
      return state.phase === 'switching' || 'deployments' in state
        ? state
        : { phase: 'hidden' }
    case 'switchStarted':
      return startSwitch(state, event.target)
    case 'switchFailed':
      return endSwitch(state, (listing) => listing)
    case 'defaultChanged':
      return endSwitch(state, (listing) => ({
        ...listing,
        defaultDeploymentId: event.defaultDeploymentId,
        goneDefaultDeploymentId: null
      }))
    case 'followedInPlace':
      return endSwitch(state, (listing) => ({
        ...listing,
        pickSource: 'workspace_default'
      }))
    case 'workspaceChanged':
      return { phase: 'idle' }
  }
}

function withListing(
  state: DeploymentPickState,
  listing: DeploymentListing
): DeploymentPickState {
  if (state.phase !== 'switching') return { phase: 'ready', ...listing }
  return { phase: 'switching', target: state.target, ...listing }
}

function startSwitch(
  state: DeploymentPickState,
  target: string | null
): DeploymentPickState {
  if (state.phase === 'switching') return state
  if (state.phase === 'ready') {
    return { phase: 'switching', target, ...listingOf(state) }
  }
  return { phase: 'switching', target, previousPhase: state.phase }
}

function endSwitch(
  state: DeploymentPickState,
  shown: (listing: DeploymentListing) => DeploymentListing
): DeploymentPickState {
  if (state.phase !== 'switching') return state
  if (!('deployments' in state)) return { phase: state.previousPhase }
  return { phase: 'ready', ...shown(listingOf(state)) }
}

/**
 * What changed between the deployment a page booted on and the one it runs
 * on now (null for Comfy Cloud in both): `release` when the same deployment
 * runs another Release, `deployment` when it runs on another deployment or
 * Comfy Cloud with other nodes, null when its nodes are the same.
 */
export function changeBetween(
  boot: WorkspaceDeployment | null,
  now: WorkspaceDeployment | null
): 'release' | 'deployment' | null {
  if (releaseOf(boot) === releaseOf(now)) return null
  return deploymentOf(boot) === deploymentOf(now) ? 'release' : 'deployment'
}

function releaseOf(deployment: WorkspaceDeployment | null): string | null {
  return deployment?.release_id ?? null
}

function deploymentOf(deployment: WorkspaceDeployment | null): string | null {
  return deployment?.deployment_id ?? null
}
