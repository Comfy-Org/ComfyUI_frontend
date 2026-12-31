import type { WorkflowChangeTracker } from '@/platform/workflow/management/stores/comfyWorkflow'

// Startup can persist a normalized graph before the Agent panel mounts.
// A reload or replacement gets a different tracker, even at the same path.
export const lastPersistedDraft = new WeakMap<WorkflowChangeTracker, string>()
