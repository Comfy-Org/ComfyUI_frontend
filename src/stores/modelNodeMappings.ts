const loraStackFilename = /^loras\.(?:0|[1-9]\d*)\.lora_name$/

export const MODEL_NODE_MAPPINGS: ReadonlyArray<
  readonly [string, string, string | RegExp]
> = [
  ['checkpoints', 'CheckpointLoaderSimple', 'ckpt_name'],
  ['checkpoints', 'ImageOnlyCheckpointLoader', 'ckpt_name'],
  ['loras', 'LoraLoader', 'lora_name'],
  ['loras', 'LoraLoaderModelOnly', 'lora_name'],
  ['loras', 'LoadLoraModel', loraStackFilename],
  ['loras', 'LoadLoraTextEncoder', loraStackFilename],
  ['vae', 'VAELoader', 'vae_name'],
  ['controlnet', 'ControlNetLoader', 'control_net_name'],
  ['diffusion_models', 'UNETLoader', 'unet_name'],
  ['upscale_models', 'UpscaleModelLoader', 'model_name'],
  ['style_models', 'StyleModelLoader', 'style_model_name'],
  ['gligen', 'GLIGENLoader', 'gligen_name'],
  ['clip_vision', 'CLIPVisionLoader', 'clip_name'],
  ['text_encoders', 'CLIPLoader', 'clip_name'],
  ['audio_encoders', 'AudioEncoderLoader', 'audio_encoder_name'],
  ['model_patches', 'ModelPatchLoader', 'name'],
  ['latent_upscale_models', 'LatentUpscaleModelLoader', 'model_name'],

  ['animatediff_models', 'ADE_LoadAnimateDiffModel', 'model_name'],
  ['animatediff_motion_lora', 'ADE_AnimateDiffLoRALoader', 'name'],

  ['chatterbox/chatterbox', 'FL_ChatterboxTTS', ''],
  ['chatterbox/chatterbox_turbo', 'FL_ChatterboxTurboTTS', ''],
  ['chatterbox/chatterbox_multilingual', 'FL_ChatterboxMultilingualTTS', ''],
  ['chatterbox/chatterbox_vc', 'FL_ChatterboxVC', ''],

  ['sam2', 'DownloadAndLoadSAM2Model', 'model'],
  ['sams', 'SAMLoader', 'model_name'],

  ['depthanything3', 'DownloadAndLoadDepthAnythingV3Model', 'model'],

  ['ipadapter', 'IPAdapterModelLoader', 'ipadapter_file'],

  ['nlf', 'LoadNLFModel', 'nlf_model'],

  ['FlashVSR', 'FlashVSRNode', ''],
  ['FlashVSR-v1.1', 'FlashVSRNode', ''],

  ['SEEDVR2', 'SeedVR2LoadDiTModel', 'model'],

  ['LLM/checkpoints', 'LoadChatGLM3', 'chatglm3_checkpoint'],

  ['liveportrait', 'DownloadAndLoadLivePortraitModels', ''],

  ['mimicmotion', 'DownloadAndLoadMimicMotionModel', 'model'],
  ['dwpose', 'MimicMotionGetPoses', ''],

  ['face_parsing', 'FaceParsingModelLoader(FaceParsing)', ''],

  ['rife', 'RIFE VFI', 'ckpt_name'],

  ['UltraShape', 'UltraShapeLoadModel', 'checkpoint'],

  ['detection', 'OnnxDetectionModelLoader', 'yolo_model'],

  ['CogVideo', 'DownloadAndLoadCogVideoModel', ''],
  ['CogVideo/ControlNet', 'DownloadAndLoadCogVideoControlNet', ''],

  ['checkpoints', 'DynamiCrafterModelLoader', 'ckpt_name'],
  ['controlnet', 'DynamiCrafterCNLoader', 'ckpt_name'],

  ['inpaint', 'INPAINT_LoadInpaintModel', 'model_name'],
  ['inpaint', 'INPAINT_LoadFooocusInpaint', 'head'],
  ['inpaint', 'INPAINT_LoadFooocusInpaint', 'patch'],

  ['yolo', 'LayerMask: ObjectDetectorYOLO8', 'yolo_model'],

  ['mediapipe', 'LivePortraitLoadMediaPipeCropper', ''],

  ['superprompt-v1', 'Superprompt', ''],

  ['background_removal', 'LoadBackgroundRemovalModel', 'bg_removal_name'],

  ['frame_interpolation', 'FrameInterpolationModelLoader', 'model_name'],

  ['film', 'FILM VFI', 'ckpt_name'],
  ['atm', 'ATM VFI', 'ckpt_name'],
  ['momo', 'MOMO VFI', 'ckpt_name'],

  ['diffusion_models', 'MelBandRoFormerModelLoader', 'model_name'],

  ['geometry_estimation', 'LoadMoGeModel', 'model_name'],

  ['optical_flow', 'OpticalFlowLoader', 'model_name'],

  ['loras', 'WanVideoLoraSelect', 'lora'],

  ['loras', 'LTXICLoRALoaderModelOnly', 'lora_name'],
] as const satisfies ReadonlyArray<readonly [string, string, string | RegExp]>
