import type {
  WorkspaceDeployment,
  WorkspaceDeploymentList,
} from '@/platform/workspace/api/workspaceApi'

export type DeploymentPickSource = 'browser' | 'workspace_default'

interface DeploymentListing {
  deployments: WorkspaceDeployment[]
  pickedDeploymentId: string | null
  pickSource: DeploymentPickSource | null
  defaultDeploymentId: string | null
  gonePickedDeploymentId: string | null
  pickRequired: boolean
  goneDefaultDeploymentId: string | null
  buildsVisible: boolean
}

export type DeploymentPickState =
  | { phase: 'idle' }
  | { phase: 'hidden' }
  | ({ phase: 'ready' } & DeploymentListing)
  | ({ phase: 'switching'; target: string | null } & DeploymentListing)
  | {
      phase: 'switching'
      target: string | null
      previousPhase: 'idle' | 'hidden'
    }

export type DeploymentPickEvent =
  | ({ type: 'loaded' } & DeploymentListing)
  | { type: 'loadRefused' }
  | { type: 'loadFailed' }
  | { type: 'switchStarted'; target: string | null }
  | { type: 'switchFailed' }
  | { type: 'defaultChanged'; defaultDeploymentId: string | null }
  | { type: 'followedInPlace' }
  | { type: 'workspaceChanged' }

export function loadedEvent(
  listing: WorkspaceDeploymentList,
): DeploymentPickEvent {
  return {
    type: 'loaded',
    deployments: listing.items,
    pickedDeploymentId: listing.picked_deployment_id ?? null,
    pickSource: listing.pick_source ?? null,
    defaultDeploymentId: listing.default_deployment_id ?? null,
    gonePickedDeploymentId: listing.gone_picked_deployment_id ?? null,
    pickRequired: listing.pick_required,
    goneDefaultDeploymentId: listing.gone_default_deployment_id ?? null,
    buildsVisible: listing.builds_visible,
  }
}

function listingOf(source: DeploymentListing): DeploymentListing {
  return {
    deployments: source.deployments,
    pickedDeploymentId: source.pickedDeploymentId,
    pickSource: source.pickSource,
    defaultDeploymentId: source.defaultDeploymentId,
    gonePickedDeploymentId: source.gonePickedDeploymentId,
    pickRequired: source.pickRequired,
    goneDefaultDeploymentId: source.goneDefaultDeploymentId,
    buildsVisible: source.buildsVisible,
  }
}

export function reduceDeploymentPick(
  state: DeploymentPickState,
  event: DeploymentPickEvent,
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
        goneDefaultDeploymentId: null,
      }))
    case 'followedInPlace':
      return endSwitch(state, (listing) => ({
        ...listing,
        pickSource: 'workspace_default',
      }))
    case 'workspaceChanged':
      return { phase: 'idle' }
  }
}

function withListing(
  state: DeploymentPickState,
  listing: DeploymentListing,
): DeploymentPickState {
  if (state.phase !== 'switching') return { phase: 'ready', ...listing }
  return { phase: 'switching', target: state.target, ...listing }
}

function startSwitch(
  state: DeploymentPickState,
  target: string | null,
): DeploymentPickState {
  if (state.phase === 'switching') return state
  if (state.phase === 'ready') {
    return { phase: 'switching', target, ...listingOf(state) }
  }
  return { phase: 'switching', target, previousPhase: state.phase }
}

function endSwitch(
  state: DeploymentPickState,
  shown: (listing: DeploymentListing) => DeploymentListing,
): DeploymentPickState {
  if (state.phase !== 'switching') return state
  if (!('deployments' in state)) return { phase: state.previousPhase }
  return { phase: 'ready', ...shown(listingOf(state)) }
}

export function changeBetween(
  boot: WorkspaceDeployment | null,
  now: WorkspaceDeployment | null,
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
