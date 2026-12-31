import { describe, expect, it } from 'vitest'

import { resolveModelOption } from '@/platform/workflowErrors/missingModel/modelReplacements'

describe('resolveModelOption suggestions', () => {
  it.for([
    {
      case: 'the same file in a Windows subfolder',
      missing: 'minimax_h3_image_pruned_int8_convrot.safetensors',
      options: [
        'MiniMax.H3.Image\\minimax_h3_image_pruned_int8_convrot.safetensors',
        'minimax_h3_image_vae_fp16.safetensors',
      ],
      expected: [
        'MiniMax.H3.Image\\minimax_h3_image_pruned_int8_convrot.safetensors',
      ],
    },
    {
      case: 'the same file at the root when the workflow names a subfolder',
      missing: 'flux/flux1-dev.safetensors',
      options: ['flux1-dev.safetensors', 'flux1-schnell.safetensors'],
      expected: ['flux1-dev.safetensors'],
    },
    {
      case: 'the same model at a different quantization method',
      missing: 'qwen3.5_9b_w4a8_gptq.safetensors',
      options: [
        'MOSS\\qwen3.5_9b_int8_convrot.safetensors',
        'MOSS\\qwen3.5_4b_int8_convrot.safetensors',
        'qwen3vl_32b_minimax_h3_int8_convrot.safetensors',
      ],
      expected: ['MOSS\\qwen3.5_9b_int8_convrot.safetensors'],
    },
    {
      case: 'float precision and fp8 layout variants',
      missing: 'flux1-dev-fp8-e4m3fn.safetensors',
      options: [
        'flux1-dev-bf16.safetensors',
        'flux1-dev.safetensors',
        'flux1-schnell-fp8-e4m3fn.safetensors',
      ],
      expected: ['flux1-dev-bf16.safetensors', 'flux1-dev.safetensors'],
    },
    {
      case: 'GGUF quant levels',
      missing: 'wan2.1-t2v-14b-Q4_K_M.gguf',
      options: [
        'wan2.1-t2v-14b-Q8_0.gguf',
        'wan2.1-t2v-1.3b-Q8_0.gguf',
        'wan2.1-t2v-14b-q5-k-s.gguf',
      ],
      expected: ['wan2.1-t2v-14b-Q8_0.gguf', 'wan2.1-t2v-14b-q5-k-s.gguf'],
    },
    {
      case: 'the same file in a subfolder ahead of a quantization variant',
      missing: 'model_fp16.safetensors',
      options: ['model_bf16.safetensors', 'sub/model_fp16.safetensors'],
      expected: ['sub/model_fp16.safetensors', 'model_bf16.safetensors'],
    },
    {
      case: 'mixed-precision and bit-width variants',
      missing: 'flux2_dev_fp8mixed.safetensors',
      options: [
        'flux2_dev_bf16.safetensors',
        'flux2_klein_fp8mixed.safetensors',
      ],
      expected: ['flux2_dev_bf16.safetensors'],
    },
    {
      case: 'nothing from a different model folder sharing a generic file name',
      missing: 'controlnet-canny-sdxl/diffusion_pytorch_model.fp16.safetensors',
      options: [
        'controlnet-depth-sdxl\\diffusion_pytorch_model.fp16.safetensors',
        'controlnet-depth-sdxl/diffusion_pytorch_model.safetensors',
      ],
      expected: [],
    },
    {
      case: 'nothing from a different parent path ending in the same folder',
      missing: 'sdxl/canny/model.safetensors',
      options: ['sd15/canny/model.safetensors'],
      expected: [],
    },
    {
      case: 'nothing when mixed is part of the model name',
      missing: 'mixed_style_lora.safetensors',
      options: ['style_lora.safetensors'],
      expected: [],
    },
    {
      case: 'nothing when quant is part of the model name',
      missing: 'detail_tweaker_quant.safetensors',
      options: ['detail_tweaker.safetensors'],
      expected: [],
    },
    {
      case: 'nothing when scaled is part of the model name',
      missing: 'detail_tweaker.safetensors',
      options: ['detail_tweaker_scaled.safetensors'],
      expected: [],
    },
    {
      case: 'nothing across file extensions',
      missing: 'sd3_fp16.safetensors',
      options: ['sd3.5_large', 'sd3_fp16.safetensors.bak'],
      expected: [],
    },
    {
      case: 'nothing for a name that is only a quantization tag',
      missing: 'fp16.safetensors',
      options: ['bf16.safetensors'],
      expected: [],
    },
    {
      case: 'at most three suggestions',
      missing: 'model_fp16.safetensors',
      options: [
        'model_bf16.safetensors',
        'model_fp32.safetensors',
        'model_fp8_scaled.safetensors',
        'model_int8.safetensors',
      ],
      expected: [
        'model_bf16.safetensors',
        'model_fp32.safetensors',
        'model_fp8_scaled.safetensors',
      ],
    },
  ])('suggests $case', ({ missing, options, expected }) => {
    expect(resolveModelOption(missing, options, 'Never')).toEqual({
      status: 'missing',
      replacements: expected,
    })
  })

  it('reflects options added to the same list after an earlier lookup', () => {
    const options = ['other.safetensors']
    resolveModelOption('m_fp16.safetensors', options, 'Never')
    options.push('m_bf16.safetensors')

    expect(resolveModelOption('m_fp16.safetensors', options, 'Never')).toEqual({
      status: 'missing',
      replacements: ['m_bf16.safetensors'],
    })
  })
})

describe('resolveModelOption resolution', () => {
  it.for([
    {
      case: 'the listed value itself',
      mode: 'Never',
      missing: 'flux\\flux1-dev.safetensors',
      options: ['flux/flux1-dev.safetensors', 'flux\\flux1-dev.safetensors'],
      expected: { status: 'listed', option: 'flux\\flux1-dev.safetensors' },
    },
    {
      case: 'the listed spelling of a separator-only difference',
      mode: 'Never',
      missing: 'flux/flux1-dev.safetensors',
      options: ['flux\\flux1-dev.safetensors'],
      expected: { status: 'listed', option: 'flux\\flux1-dev.safetensors' },
    },
    {
      case: 'nothing when set to Never',
      mode: 'Never',
      missing: 'flux/flux1-dev.safetensors',
      options: ['flux1-dev.safetensors'],
      expected: { status: 'missing' },
    },
    {
      case: 'the one same-named file in another folder',
      mode: 'Exact name',
      missing: 'flux/flux1-dev.safetensors',
      options: ['flux1-dev.safetensors', 'flux1-schnell.safetensors'],
      expected: { status: 'replaced', option: 'flux1-dev.safetensors' },
    },
    {
      case: 'nothing when two folders hold the same name',
      mode: 'Exact name',
      missing: 'flux1-dev.safetensors',
      options: ['a\\flux1-dev.safetensors', 'b\\flux1-dev.safetensors'],
      expected: { status: 'missing' },
    },
    {
      case: 'nothing when the name differs only by letter case',
      mode: 'Exact name',
      missing: 'Flux1-Dev.safetensors',
      options: ['models\\flux1-dev.safetensors'],
      expected: { status: 'missing' },
    },
    {
      case: 'no quantization variant under Exact name',
      mode: 'Exact name',
      missing: 'flux1-dev-fp8.safetensors',
      options: ['flux1-dev-bf16.safetensors'],
      expected: { status: 'missing' },
    },
    {
      case: 'the one quantization variant',
      mode: 'Alternative quantization',
      missing: 'flux1-dev-fp8.safetensors',
      options: ['flux1-dev-bf16.safetensors', 'flux1-schnell-bf16.safetensors'],
      expected: { status: 'replaced', option: 'flux1-dev-bf16.safetensors' },
    },
    {
      case: 'nothing when only non-Latin letters tell the models apart',
      mode: 'Alternative quantization',
      missing: '猫-v1-fp8.safetensors',
      options: ['狗-v1-bf16.safetensors'],
      expected: { status: 'missing' },
    },
    {
      case: 'nothing when two quantization variants match',
      mode: 'Alternative quantization',
      missing: 'flux1-dev-fp8.safetensors',
      options: ['flux1-dev-bf16.safetensors', 'flux1-dev-fp16.safetensors'],
      expected: { status: 'missing' },
    },
    {
      case: 'no quantization variant when same-named files are ambiguous',
      mode: 'Alternative quantization',
      missing: 'flux1-dev-fp8.safetensors',
      options: [
        'a\\flux1-dev-fp8.safetensors',
        'b\\flux1-dev-fp8.safetensors',
        'flux1-dev-bf16.safetensors',
      ],
      expected: { status: 'missing' },
    },
    {
      case: 'no quantization variant while the same file sits in a sibling folder',
      mode: 'Alternative quantization',
      missing: 'old/flux1-dev-fp8.safetensors',
      options: ['new/flux1-dev-fp8.safetensors', 'flux1-dev-bf16.safetensors'],
      expected: { status: 'missing' },
    },
    {
      case: 'nothing when the folder differs only by letter case',
      mode: 'Exact name',
      missing: 'FLUX/flux1-dev.safetensors',
      options: ['flux/flux1-dev.safetensors'],
      expected: { status: 'missing' },
    },
    {
      case: 'no quantization variant whose folder differs only by letter case',
      mode: 'Alternative quantization',
      missing: 'sub/flux1-dev-fp8.safetensors',
      options: ['SUB/flux1-dev-bf16.safetensors'],
      expected: { status: 'missing' },
    },
    {
      case: 'the quantization variant in the same folder',
      mode: 'Alternative quantization',
      missing: 'sub\\flux1-dev-fp8.safetensors',
      options: ['sub/flux1-dev-bf16.safetensors'],
      expected: {
        status: 'replaced',
        option: 'sub/flux1-dev-bf16.safetensors',
      },
    },
    {
      case: 'nothing when only a vowel sign tells the models apart',
      mode: 'Alternative quantization',
      missing: 'मॉडल-v1-fp8.safetensors',
      options: ['मोडल-v1-bf16.safetensors'],
      expected: { status: 'missing' },
    },
    {
      case: 'nothing when only a decomposed accent tells the models apart',
      mode: 'Alternative quantization',
      missing: 'cafe\u0301-fp8.safetensors',
      options: ['cafe-bf16.safetensors'],
      expected: { status: 'missing' },
    },
    {
      case: 'nothing when only separators differ and neither names a quantization',
      mode: 'Alternative quantization',
      missing: 'flux1-dev.safetensors',
      options: ['flux1_dev.safetensors'],
      expected: { status: 'missing' },
    },
    {
      case: 'no quantization variant that differs by letter case',
      mode: 'Alternative quantization',
      missing: 'Flux1-Dev-fp8.safetensors',
      options: ['flux1-dev-bf16.safetensors'],
      expected: { status: 'missing' },
    },
  ] as const)('picks $case', ({ mode, missing, options, expected }) => {
    expect(resolveModelOption(missing, options, mode)).toMatchObject(expected)
  })
})
