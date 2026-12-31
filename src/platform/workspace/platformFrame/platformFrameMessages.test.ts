import { describe, expect, it } from 'vitest'

import { readFrameMessage } from './platformFrameMessages'

describe('readFrameMessage', () => {
  it.for([
    { type: 'ready', signedIn: false },
    { type: 'ready', signedIn: true, userId: 'uid-ana' },
    { type: 'ready', signedIn: true, userId: null },
    { type: 'token-wanted', userId: 'uid-ana' },
    { type: 'step-shown', step: 'models' },
    { type: 'content-height', height: 304 },
    { type: 'content-height', height: null },
    { type: 'limit-shown', shown: true },
    { type: 'limit-shown', shown: false },
    { type: 'dismiss' },
    { type: 'escape' },
    {
      type: 'builder-state',
      sessionId: 'e4acdb3b-43b1-4671-8ce4-f6917042fad5',
      compatibility: 'empty',
      guidance: 'empty',
      acted: true,
      continued: true,
    },
    {
      type: 'build-started',
      kind: 'update',
      buildId: 'b-1',
      releaseId: 'r-2',
      version: 2,
      deploymentId: 'd-1',
      deploymentName: 'portrait-upscale',
    },
    {
      type: 'build-progress',
      releaseId: 'r-2',
      step: 3,
      of: 5,
      label: 'Installing nodes',
    },
    { type: 'build-failed', releaseId: 'r-2', reason: 'pip failed' },
    { type: 'deploy-sent', releaseId: 'r-2', deploymentId: 'd-1' },
    { type: 'deployment-ready', releaseId: 'r-2', deploymentId: 'd-1' },
    {
      type: 'deploy-failed',
      releaseId: 'r-2',
      deploymentId: 'd-1',
      reason: 'timed_out',
    },
  ])('takes $type as Platform sends it (case %$)', (message) => {
    expect(readFrameMessage(message)).toEqual(message)
  })

  it('keeps the added model names Platform sends with build-started', () => {
    expect(
      readFrameMessage({
        type: 'build-started',
        kind: 'update',
        buildId: 'b-1',
        releaseId: 'r-2',
        version: 2,
        deploymentId: 'd-1',
        deploymentName: 'portrait-upscale',
        models: [' a.safetensors ', 'a.safetensors', 7, '', 'b.safetensors'],
      }),
    ).toMatchObject({ models: ['a.safetensors', 'b.safetensors'] })
  })

  it.for([[], 'a.safetensors', [3]])(
    'leaves models out when Platform names none (%j)',
    (models) => {
      expect(
        readFrameMessage({
          type: 'build-started',
          kind: 'update',
          buildId: 'b-1',
          releaseId: 'r-2',
          version: 2,
          deploymentId: 'd-1',
          deploymentName: 'portrait-upscale',
          models,
        }),
      ).not.toHaveProperty('models')
    },
  )

  it('keeps the Build name Platform sends with build-started', () => {
    expect(
      readFrameMessage({
        type: 'build-started',
        kind: 'new',
        buildId: 'b-1',
        releaseId: 'r-1',
        version: 1,
        deploymentId: '',
        deploymentName: 'test1',
        buildName: ' Flux Studio ',
      }),
    ).toMatchObject({ deploymentName: 'test1', buildName: 'Flux Studio' })
  })

  it.for([
    { label: 'blank', buildName: '  ' },
    { label: 'not a string', buildName: 7 },
  ])('drops a Build name that is $label', ({ buildName }) => {
    expect(
      readFrameMessage({
        type: 'build-started',
        kind: 'new',
        buildId: 'b-1',
        releaseId: 'r-1',
        version: 1,
        deploymentId: '',
        deploymentName: 'test1',
        buildName,
      }),
    ).not.toHaveProperty('buildName')
  })

  it.for([
    { label: 'a string', data: 'ready' },
    { label: 'null', data: null },
    { label: 'an array', data: [{ type: 'ready', signedIn: false }] },
    { label: 'an unknown type', data: { type: 'close' } },
    { label: 'ready with no signedIn', data: { type: 'ready' } },
    {
      label: 'ready with a numeric userId',
      data: { type: 'ready', signedIn: true, userId: 7 },
    },
    { label: 'token-wanted with no userId', data: { type: 'token-wanted' } },
    {
      label: 'builder-state with free text instead of a session id',
      data: {
        type: 'builder-state',
        sessionId: 'portrait.json',
        compatibility: 'unknown',
        guidance: 'none',
        acted: false,
        continued: false,
      },
    },
    {
      label: 'step-shown with a step the editor does not size',
      data: { type: 'step-shown', step: 'nodes' },
    },
    {
      label: 'content-height as a string',
      data: { type: 'content-height', height: '304px' },
    },
    {
      label: 'content-height of no pixels',
      data: { type: 'content-height', height: 0 },
    },
    {
      label: 'limit-shown with no shown flag',
      data: { type: 'limit-shown' },
    },
    {
      label: 'limit-shown as a string',
      data: { type: 'limit-shown', shown: 'true' },
    },
    {
      label: 'build-started with an unknown kind',
      data: {
        type: 'build-started',
        kind: 'delete',
        buildId: 'b-1',
        releaseId: 'r-2',
        version: 2,
        deploymentId: 'd-1',
        deploymentName: 'portrait-upscale',
      },
    },
    {
      label: 'build-progress with a step that is not a number',
      data: {
        type: 'build-progress',
        releaseId: 'r-2',
        step: '3',
        of: 5,
        label: 'Installing nodes',
      },
    },
    {
      label: 'deploy-failed with no reason',
      data: { type: 'deploy-failed', releaseId: 'r-2', deploymentId: 'd-1' },
    },
    {
      label: 'build-waiting, which Platform does not send',
      data: { type: 'build-waiting', releaseId: 'r-2', deploymentId: 'd-1' },
    },
    {
      label: 'deployment-ready with no deployment',
      data: { type: 'deployment-ready', releaseId: 'r-2' },
    },
  ])('drops $label', ({ data }) => {
    expect(readFrameMessage(data)).toBeNull()
  })

  it('keeps only the fields of the contract', () => {
    expect(
      readFrameMessage({
        type: 'deploy-sent',
        releaseId: 'r-2',
        deploymentId: 'd-1',
        run: 'rm -rf /',
      }),
    ).toEqual({ type: 'deploy-sent', releaseId: 'r-2', deploymentId: 'd-1' })
  })
})
