import type { JobListItem } from '@comfyorg/api-client/jobs/jobTypes'
import { TaskItemImpl } from '@comfyorg/api-client/jobs/taskItem'
import { describe, expect, it } from 'vitest'
import { createI18n } from 'vue-i18n'

import type {
  JobState,
  BuildJobDisplayCtx,
} from '@/platform/queue/presentation/queueDisplay'
import {
  buildJobDisplay,
  iconForJobState,
  jobStateFromTask,
  withDeploymentBuildName,
} from '@/platform/queue/presentation/queueDisplay'

type QueueDisplayTask = Parameters<typeof buildJobDisplay>[0]
type PreviewOutput = NonNullable<QueueDisplayTask['previewOutput']>

function createJob(
  status: JobListItem['status'],
  overrides: Partial<JobListItem> = {},
): JobListItem {
  return {
    id: 'job-123456',
    status,
    create_time: 1_710_000_000_000,
    priority: 12,
    ...overrides,
  }
}

function createTask({
  job,
  jobId = 'job-123456',
  createTime = 1_710_000_000_000,
  executionTime,
  executionTimeInSeconds,
  previewOutput,
}: {
  job?: Partial<JobListItem>
  jobId?: string
  createTime?: number
  executionTime?: number
  executionTimeInSeconds?: number
  previewOutput?: PreviewOutput
} = {}): QueueDisplayTask {
  return {
    job: createJob(job?.status ?? 'pending', job),
    jobId,
    createTime,
    executionTime,
    executionTimeInSeconds,
    previewOutput,
  } as QueueDisplayTask
}

function createCtx(
  overrides: Partial<BuildJobDisplayCtx> = {},
): BuildJobDisplayCtx {
  return {
    t: (key, values) => {
      const entries = Object.entries(values ?? {})
      if (!entries.length) return key

      return `${key}(${entries
        .map(([name, value]) => `${name}=${String(value)}`)
        .join(',')})`
    },
    locale: 'en-US',
    formatClockTimeFn: (ts, locale) => `${locale}:${ts}`,
    isActive: false,
    ...overrides,
  }
}

describe('iconForJobState', () => {
  it.for<[JobState, string]>([
    ['pending', 'icon-[lucide--loader-circle]'],
    ['initialization', 'icon-[lucide--server-crash]'],
    ['running', 'icon-[lucide--zap]'],
    ['completed', 'icon-[lucide--check-check]'],
    ['failed', 'icon-[lucide--alert-circle]'],
    ['cancelled', 'icon-[lucide--circle-slash]'],
  ])('maps %s to its icon', ([state, icon]) => {
    expect(iconForJobState(state)).toBe(icon)
  })
})

describe('jobStateFromTask', () => {
  it('maps a budget-held job to the held state', () => {
    const task = new TaskItemImpl(createJob('held_budget', { id: 'held-1' }))

    expect(jobStateFromTask(task)).toBe('held')
  })

  it.for<{ status: JobListItem['status']; state: JobState }>([
    { status: 'failed', state: 'failed' },
    { status: 'cancelled', state: 'cancelled' },
  ])('maps a $status job to the $state state', ({ status, state }) => {
    const task = new TaskItemImpl(createJob(status, { id: 'done-1' }))

    expect(jobStateFromTask(task)).toBe(state)
  })
})

describe('buildJobDisplay', () => {
  it.for([
    { reason: 'workspace_cap_exceeded', secondary: 'queue.heldBudgetUsedUp' },
    { reason: 'user_cap_exceeded', secondary: 'queue.heldBudgetUsedUp' },
    { reason: 'api_key_cap_exceeded', secondary: 'queue.heldBudgetUsedUp' },
    {
      reason: 'budget_check_unavailable',
      secondary: 'queue.heldBudgetCheckUnavailable',
    },
    { reason: 'something_new', secondary: '' },
  ])('shows a held job as on hold for $reason', ({ reason, secondary }) => {
    const task = createTask({
      job: {
        status: 'held_budget',
        budget_hold: { reason, can_resume: false },
      },
    })

    expect(buildJobDisplay(task, 'held', createCtx())).toEqual({
      iconName: 'icon-[lucide--circle-pause]',
      primary: 'queue.onHold',
      secondary,
      showClear: false,
    })
  })

  it('shows the added hint for pending jobs when requested', () => {
    expect(
      buildJobDisplay(
        createTask(),
        'pending',
        createCtx({ showAddedHint: true }),
      ),
    ).toEqual({
      iconName: 'icon-[lucide--check]',
      primary: 'queue.jobAddedToQueue',
      secondary: 'en-US:1710000000000',
      showClear: true,
    })
  })

  it('names what a held run waits for', () => {
    expect(
      buildJobDisplay(
        createTask(),
        'pending',
        createCtx({ waitReason: 'provider' }),
      ),
    ).toMatchObject({
      iconName: 'icon-[lucide--hourglass]',
      primary: 'queue.capacity.waitingProvider',
    })
  })

  it('shows queued time for pending and initializing jobs', () => {
    expect(buildJobDisplay(createTask(), 'pending', createCtx())).toMatchObject(
      {
        iconName: 'icon-[lucide--loader-circle]',
        primary: 'queue.inQueue',
        secondary: 'en-US:1710000000000',
        showClear: true,
      },
    )

    expect(
      buildJobDisplay(createTask(), 'initialization', createCtx()),
    ).toMatchObject({
      iconName: 'icon-[lucide--server-crash]',
      primary: 'queue.initializingAlmostReady',
      secondary: 'en-US:1710000000000',
      showClear: true,
    })
  })

  it('formats active running progress from the injected context', () => {
    expect(
      buildJobDisplay(
        createTask({ job: { status: 'in_progress' } }),
        'running',
        createCtx({
          isActive: true,
          totalPercent: 42.7,
          currentNodePercent: -10,
          currentNodeName: 'KSampler',
        }),
      ),
    ).toEqual({
      iconName: 'icon-[lucide--zap]',
      primary: 'sideToolbar.queueProgressOverlay.total(percent=43%)',
      secondary:
        'KSampler sideToolbar.queueProgressOverlay.colonPercent(percent=0%)',
      showClear: true,
    })
  })

  it('uses a compact running label when the job is not active', () => {
    expect(
      buildJobDisplay(
        createTask({ job: { status: 'in_progress' } }),
        'running',
        createCtx(),
      ),
    ).toEqual({
      iconName: 'icon-[lucide--zap]',
      primary: 'g.running',
      secondary: '',
      showClear: true,
    })
  })

  it('shows local completed jobs as the preview filename', () => {
    expect(
      buildJobDisplay(
        createTask({
          job: {
            status: 'completed',
          },
          executionTimeInSeconds: 3.51,
          previewOutput: {
            filename: 'preview.png',
            subfolder: '',
            type: 'output',
            nodeId: '0',
            mediaType: 'images',
            url: '/api/view?filename=preview.png&type=output&subfolder=',
          },
        }),
        'completed',
        createCtx(),
      ),
    ).toEqual({
      iconName: 'icon-[lucide--check-check]',
      iconImageUrl: '/api/view?filename=preview.png&type=output&subfolder=',
      primary: 'preview.png',
      secondary: '3.51s',
      showClear: false,
    })
  })

  it('shows cloud completed jobs as elapsed time', () => {
    expect(
      buildJobDisplay(
        createTask({
          job: {
            status: 'completed',
          },
          executionTime: 64_000,
          executionTimeInSeconds: 64,
        }),
        'completed',
        createCtx({ isCloud: true }),
      ),
    ).toMatchObject({
      iconName: 'icon-[lucide--check-check]',
      primary: 'queue.completedIn(duration=1m 4s)',
      secondary: '64.00s',
      showClear: false,
    })
  })

  it('falls back to job title for completed jobs without a preview filename', () => {
    expect(
      buildJobDisplay(
        createTask({
          job: {
            status: 'completed',
            priority: 42,
          },
        }),
        'completed',
        createCtx(),
      ),
    ).toMatchObject({
      iconName: 'icon-[lucide--check-check]',
      primary: 'g.job #42',
      secondary: '',
      showClear: false,
    })
  })

  it('shows failed jobs as clearable failures', () => {
    expect(buildJobDisplay(createTask(), 'failed', createCtx())).toEqual({
      iconName: 'icon-[lucide--alert-circle]',
      primary: 'g.failed',
      secondary: 'g.failed',
      showClear: true,
    })
  })

  it('shows cancelled jobs as cancelled with their queued time', () => {
    expect(buildJobDisplay(createTask(), 'cancelled', createCtx())).toEqual({
      iconName: 'icon-[lucide--circle-slash]',
      primary: 'g.cancelled',
      secondary: 'en-US:1710000000000',
      showClear: true,
    })
  })
})

describe('buildJobDisplay while a model downloads', () => {
  const download = {
    name: 'my_style_v2.safetensors',
    index: 1,
    count: 1,
    bytesDownloaded: 52428800,
    bytesTotal: 152043520,
  }

  it('names the file and its size so far of the whole', () => {
    const display = buildJobDisplay(
      createTask(),
      'running',
      createCtx({ modelDownload: download }),
    )

    expect(display).toEqual({
      iconName: 'icon-[lucide--download]',
      primary: 'queue.downloadingModel(name=my_style_v2.safetensors)',
      secondary: 'queue.downloadedOfTotal(downloaded=50 MB,total=145 MB)',
      showClear: true,
    })
  })

  it('counts the file among several and shows only the size when the total is unknown', () => {
    const display = buildJobDisplay(
      createTask(),
      'pending',
      createCtx({
        modelDownload: { ...download, index: 2, count: 3, bytesTotal: null },
      }),
    )

    expect(display.primary).toBe(
      'queue.downloadingModelOf(name=my_style_v2.safetensors,index=2,count=3)',
    )
    expect(display.secondary).toBe('50 MB')
  })
})

describe('withDeploymentBuildName', () => {
  const onFluxStudio = {
    deployment_id: 'dep-flux',
    release_id: 'rel-flux-3',
    name: 'production',
    build_name: 'Flux Studio',
    release_version: 3,
  }

  it('ends the queued time with the Build name', () => {
    const task = createTask({
      job: { status: 'pending', deployment: onFluxStudio },
    })

    expect(
      withDeploymentBuildName(
        buildJobDisplay(task, 'pending', createCtx()).secondary,
        task,
        createCtx().t,
      ),
    ).toBe('queue.onBuild(detail=en-US:1710000000000,build=Flux Studio)')
  })

  it('shows the Build name alone when the row has no other detail', () => {
    const task = createTask({
      job: { status: 'in_progress', deployment: onFluxStudio },
    })

    expect(
      withDeploymentBuildName(
        buildJobDisplay(task, 'running', createCtx()).secondary,
        task,
        createCtx().t,
      ),
    ).toBe('Flux Studio')
  })

  it('falls back to the deployment name when the Build name is absent', () => {
    const task = createTask({
      job: {
        status: 'pending',
        deployment: { ...onFluxStudio, build_name: undefined },
      },
    })

    expect(
      withDeploymentBuildName(
        buildJobDisplay(task, 'pending', createCtx()).secondary,
        task,
        createCtx().t,
      ),
    ).toBe('queue.onBuild(detail=en-US:1710000000000,build=production)')
  })

  it.for([
    ['a blank Build name', { build_name: '  ' }],
    ['a null Build name', { build_name: null }],
    [
      'a malformed release version',
      { build_name: null, release_version: 'v3' },
    ],
  ])('falls back to the deployment name for %s', ([, override]) => {
    const task = createTask({
      job: {
        status: 'pending',
        deployment: { ...onFluxStudio, ...(override as object) },
      },
    })

    expect(
      withDeploymentBuildName(
        buildJobDisplay(task, 'pending', createCtx()).secondary,
        task,
        createCtx().t,
      ),
    ).toBe('queue.onBuild(detail=en-US:1710000000000,build=production)')
  })

  it('leaves a Comfy Cloud job as it was', () => {
    const task = createTask({ job: { status: 'pending' } })

    expect(
      withDeploymentBuildName(
        buildJobDisplay(task, 'pending', createCtx()).secondary,
        task,
        createCtx().t,
      ),
    ).toBe('en-US:1710000000000')
  })

  it('leaves the row as it was when the deployment has no name to show', () => {
    const task = createTask({
      job: {
        status: 'pending',
        deployment: { deployment_id: 'dep-flux', release_id: 'rel-flux-3' },
      },
    })

    expect(
      withDeploymentBuildName(
        buildJobDisplay(task, 'pending', createCtx()).secondary,
        task,
        createCtx().t,
      ),
    ).toBe('en-US:1710000000000')
  })

  it('keeps punctuation in the detail as plain text', () => {
    const { t } = createI18n({
      legacy: false,
      locale: 'en',
      escapeParameter: true,
      messages: { en: { queue: { onBuild: '{detail} · {build}' } } },
    }).global
    const task = createTask({
      job: { status: 'pending', deployment: onFluxStudio },
    })

    expect(withDeploymentBuildName('Pass 1/2 <b>', task, t)).toBe(
      'Pass 1/2 <b> · Flux Studio',
    )
  })
})
