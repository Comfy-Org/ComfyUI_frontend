import type { MissingCompatibilityModel } from '@comfyorg/ingest-types'
import { describe, expect, it } from 'vitest'

import type {
  CloudWorkflowCheckState,
  CloudWorkflowGaps,
} from '@/platform/openOnCloud/cloudWorkflowCheck'
import type { RunOnCloudModalState } from '@/platform/openOnCloud/runOnCloudModalState'
import { runOnCloudModalState } from '@/platform/openOnCloud/runOnCloudModalState'

const lora: MissingCompatibilityModel = {
  name: 'add-detail-xl.safetensors',
  folder: 'loras',
  requires_deployment: false,
}
const checkpoint: MissingCompatibilityModel = {
  name: 'juggernautXL_v9.safetensors',
  folder: 'checkpoints',
  requires_deployment: false,
}
const pickleCheckpoint: MissingCompatibilityModel = {
  name: 'legacy/model.pkl',
  folder: 'checkpoints',
  requires_deployment: false,
}
const taesd: MissingCompatibilityModel = {
  name: 'taesd',
  folder: 'vae',
  requires_deployment: true,
}
const videoTae: MissingCompatibilityModel = {
  name: 'taehv.safetensors',
  folder: 'vae',
  requires_deployment: true,
}

const packsOnly: CloudWorkflowGaps = {
  nodePacks: ['rgthree-comfy', 'comfyui-impact-pack'],
  models: [],
}
const packsAndModel: CloudWorkflowGaps = {
  nodePacks: ['rgthree-comfy'],
  models: [lora],
}
const taesdOnly: CloudWorkflowGaps = {
  nodePacks: [],
  models: [taesd],
}
const modelFileAndVideoTae: CloudWorkflowGaps = {
  nodePacks: [],
  models: [checkpoint, videoTae],
}
const modelsOnly: CloudWorkflowGaps = {
  nodePacks: [],
  models: [lora, checkpoint, pickleCheckpoint],
}

function answered(
  verdict: Extract<CloudWorkflowCheckState, { phase: 'answered' }>['verdict'],
): CloudWorkflowCheckState {
  return { phase: 'answered', verdict }
}

describe(runOnCloudModalState, () => {
  it.for<{
    name: string
    check: CloudWorkflowCheckState
    signedIn: RunOnCloudModalState
    signedOut: RunOnCloudModalState
  }>([
    {
      name: 'no check yet: checking',
      check: { phase: 'idle' },
      signedIn: { kind: 'checking' },
      signedOut: { kind: 'checking' },
    },
    {
      name: 'a running check: checking',
      check: { phase: 'checking', run: 3 },
      signedIn: { kind: 'checking' },
      signedOut: { kind: 'checking' },
    },
    {
      name: 'Comfy Cloud can run it: Open, which asks a signed-out person to sign in',
      check: answered({ kind: 'canOpen' }),
      signedIn: { kind: 'ready', asksToSignIn: false, uncheckedInputs: [] },
      signedOut: { kind: 'ready', asksToSignIn: true, uncheckedInputs: [] },
    },
    {
      name: 'Comfy Cloud can run it but could not check a linked model: Open, naming the input',
      check: answered({
        kind: 'canOpen',
        uncheckedInputs: [
          { nodeType: 'CheckpointLoaderSimple', input: 'ckpt_name' },
        ],
      }),
      signedIn: {
        kind: 'ready',
        asksToSignIn: false,
        uncheckedInputs: [
          { nodeType: 'CheckpointLoaderSimple', input: 'ckpt_name' },
        ],
      },
      signedOut: {
        kind: 'ready',
        asksToSignIn: true,
        uncheckedInputs: [
          { nodeType: 'CheckpointLoaderSimple', input: 'ckpt_name' },
        ],
      },
    },
    {
      name: 'node packs missing: Deploy your setup',
      check: answered({ kind: 'missing', gaps: packsOnly }),
      signedIn: { kind: 'deploySetup' },
      signedOut: { kind: 'deploySetup' },
    },
    {
      name: 'node packs and models missing: Deploy your setup',
      check: answered({ kind: 'missing', gaps: packsAndModel }),
      signedIn: { kind: 'deploySetup' },
      signedOut: { kind: 'deploySetup' },
    },
    {
      name: 'a missing model that is not a file: Deploy your setup',
      check: answered({ kind: 'missing', gaps: taesdOnly }),
      signedIn: { kind: 'deploySetup' },
      signedOut: { kind: 'deploySetup' },
    },
    {
      name: 'a missing model file and a video TAE that requires deployment: Deploy your setup',
      check: answered({ kind: 'missing', gaps: modelFileAndVideoTae }),
      signedIn: { kind: 'deploySetup' },
      signedOut: { kind: 'deploySetup' },
    },
    {
      name: 'only model files missing: show the missing models',
      check: answered({ kind: 'missing', gaps: modelsOnly }),
      signedIn: {
        kind: 'missingModels',
        models: [lora, checkpoint, pickleCheckpoint],
      },
      signedOut: {
        kind: 'missingModels',
        models: [lora, checkpoint, pickleCheckpoint],
      },
    },
  ])('$name', ({ check, signedIn, signedOut }) => {
    expect(runOnCloudModalState(check, { signedIn: true })).toEqual(signedIn)
    expect(runOnCloudModalState(check, { signedIn: false })).toEqual(signedOut)
  })
})
