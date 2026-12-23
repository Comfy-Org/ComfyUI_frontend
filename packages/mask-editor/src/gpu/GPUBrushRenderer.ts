import type { Point2D, Size2D } from '@comfyorg/shared-frontend-utils/geometry'
import * as d from 'typegpu/data'
import { StrokePoint } from './gpuSchema'
import {
  brushFragment,
  brushVertex,
  blitShader,
  compositeShader,
  readbackShader,
} from './brushShaders'

const QUAD_VERTS = new Float32Array([-1, -1, 1, -1, 1, 1, -1, 1])
const QUAD_INDICES = new Uint16Array([0, 1, 2, 0, 2, 3])

const UNIFORM_BYTES_ALIGNED_TO_16 = 48
const STROKE_STRIDE = d.sizeOf(StrokePoint)
const MAX_STROKES = 10000
const UNIFORM_PADDING_F32_SLOT = 5
const READBACK_WORKGROUP_EDGE = 8

const INSTANCE_POSITION_ATTRIBUTE: GPUVertexAttribute = {
  shaderLocation: 1,
  offset: 0,
  format: 'float32x2',
}
const INSTANCE_SIZE_ATTRIBUTE: GPUVertexAttribute = {
  shaderLocation: 2,
  offset: 8,
  format: 'float32',
}
const INSTANCE_PRESSURE_ATTRIBUTE: GPUVertexAttribute = {
  shaderLocation: 3,
  offset: 12,
  format: 'float32',
}

export class GPUBrushRenderer {
  private device: GPUDevice

  private quadVertexBuffer: GPUBuffer
  private indexBuffer: GPUBuffer
  private instanceBuffer: GPUBuffer
  private uniformBuffer: GPUBuffer

  private renderPipeline: GPURenderPipeline
  private accumulatePipeline: GPURenderPipeline
  private blitPipeline: GPURenderPipeline
  private compositePipeline: GPURenderPipeline
  private compositePipelinePreview: GPURenderPipeline
  private erasePipeline: GPURenderPipeline
  private erasePipelinePreview: GPURenderPipeline
  readbackPipeline: GPUComputePipeline

  private uniformBindGroupLayout: GPUBindGroupLayout
  private textureBindGroupLayout: GPUBindGroupLayout

  private mainUniformBindGroup: GPUBindGroup

  private currentStrokeTexture: GPUTexture | null = null
  private currentStrokeView: GPUTextureView | null = null

  private compositeTextureBindGroup: GPUBindGroup | null = null
  private previewTextureBindGroup: GPUBindGroup | null = null

  private lastReadbackTexture: GPUTexture | null = null
  private lastReadbackBuffer: GPUBuffer | null = null
  private readbackBindGroup: GPUBindGroup | null = null

  private lastBackgroundTexture: GPUTexture | null = null
  private backgroundBindGroup: GPUBindGroup | null = null

  constructor(
    device: GPUDevice,
    presentationFormat: GPUTextureFormat = 'rgba8unorm',
  ) {
    this.device = device

    this.quadVertexBuffer = device.createBuffer({
      size: QUAD_VERTS.byteLength,
      usage: GPUBufferUsage.VERTEX,
      mappedAtCreation: true,
    })
    new Float32Array(this.quadVertexBuffer.getMappedRange()).set(QUAD_VERTS)
    this.quadVertexBuffer.unmap()

    this.indexBuffer = device.createBuffer({
      size: QUAD_INDICES.byteLength,
      usage: GPUBufferUsage.INDEX,
      mappedAtCreation: true,
    })
    new Uint16Array(this.indexBuffer.getMappedRange()).set(QUAD_INDICES)
    this.indexBuffer.unmap()

    this.instanceBuffer = device.createBuffer({
      size: MAX_STROKES * STROKE_STRIDE,
      usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
    })

    this.uniformBuffer = device.createBuffer({
      size: UNIFORM_BYTES_ALIGNED_TO_16,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    })

    const brushModuleV = device.createShaderModule({ code: brushVertex })
    const brushModuleF = device.createShaderModule({ code: brushFragment })

    this.uniformBindGroupLayout = device.createBindGroupLayout({
      entries: [
        {
          binding: 0,
          visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
          buffer: { type: 'uniform' },
        },
      ],
    })

    this.textureBindGroupLayout = device.createBindGroupLayout({
      entries: [
        {
          binding: 0,
          visibility: GPUShaderStage.FRAGMENT,
          texture: {},
        },
      ],
    })

    this.mainUniformBindGroup = device.createBindGroup({
      layout: this.uniformBindGroupLayout,
      entries: [{ binding: 0, resource: { buffer: this.uniformBuffer } }],
    })

    const renderPipelineLayout = device.createPipelineLayout({
      bindGroupLayouts: [this.uniformBindGroupLayout],
    })

    this.renderPipeline = device.createRenderPipeline({
      layout: renderPipelineLayout,
      vertex: {
        module: brushModuleV,
        entryPoint: 'vs',
        buffers: [
          {
            arrayStride: 8,
            stepMode: 'vertex',
            attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x2' }],
          },
          {
            arrayStride: 16,
            stepMode: 'instance',
            attributes: [
              INSTANCE_POSITION_ATTRIBUTE,
              INSTANCE_SIZE_ATTRIBUTE,
              INSTANCE_PRESSURE_ATTRIBUTE,
            ],
          },
        ],
      },
      fragment: {
        module: brushModuleF,
        entryPoint: 'fs',
        targets: [
          {
            format: 'rgba8unorm',
            blend: {
              color: {
                srcFactor: 'one',
                dstFactor: 'one-minus-src-alpha',
                operation: 'add',
              },
              alpha: {
                srcFactor: 'one',
                dstFactor: 'one-minus-src-alpha',
                operation: 'add',
              },
            },
          },
        ],
      },
      primitive: { topology: 'triangle-list' },
    })

    this.accumulatePipeline = device.createRenderPipeline({
      layout: renderPipelineLayout,
      vertex: {
        module: brushModuleV,
        entryPoint: 'vs',
        buffers: [
          {
            arrayStride: 8,
            stepMode: 'vertex',
            attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x2' }],
          },
          {
            arrayStride: 16,
            stepMode: 'instance',
            attributes: [
              INSTANCE_POSITION_ATTRIBUTE,
              INSTANCE_SIZE_ATTRIBUTE,
              INSTANCE_PRESSURE_ATTRIBUTE,
            ],
          },
        ],
      },
      fragment: {
        module: brushModuleF,
        entryPoint: 'fs',
        targets: [
          {
            format: 'rgba8unorm',
            blend: {
              color: {
                srcFactor: 'one',
                dstFactor: 'one',
                operation: 'max',
              },
              alpha: {
                srcFactor: 'one',
                dstFactor: 'one',
                operation: 'max',
              },
            },
          },
        ],
      },
      primitive: { topology: 'triangle-list' },
    })

    const blitPipelineLayout = device.createPipelineLayout({
      bindGroupLayouts: [this.textureBindGroupLayout],
    })

    this.blitPipeline = device.createRenderPipeline({
      layout: blitPipelineLayout,
      vertex: {
        module: device.createShaderModule({ code: blitShader }),
        entryPoint: 'vs',
      },
      fragment: {
        module: device.createShaderModule({ code: blitShader }),
        entryPoint: 'fs',
        targets: [
          {
            format: presentationFormat,
            blend: {
              color: {
                srcFactor: 'one',
                dstFactor: 'one-minus-src-alpha',
                operation: 'add',
              },
              alpha: {
                srcFactor: 'one',
                dstFactor: 'one-minus-src-alpha',
                operation: 'add',
              },
            },
          },
        ],
      },
      primitive: { topology: 'triangle-list' },
    })

    const compositePipelineLayout = device.createPipelineLayout({
      bindGroupLayouts: [
        this.textureBindGroupLayout,
        this.uniformBindGroupLayout,
      ],
    })

    this.compositePipeline = device.createRenderPipeline({
      layout: compositePipelineLayout,
      vertex: {
        module: device.createShaderModule({ code: compositeShader }),
        entryPoint: 'vs',
      },
      fragment: {
        module: device.createShaderModule({ code: compositeShader }),
        entryPoint: 'fs',
        targets: [
          {
            format: 'rgba8unorm',
            blend: {
              color: {
                srcFactor: 'one',
                dstFactor: 'one-minus-src-alpha',
                operation: 'add',
              },
              alpha: {
                srcFactor: 'one',
                dstFactor: 'one-minus-src-alpha',
                operation: 'add',
              },
            },
          },
        ],
      },
      primitive: { topology: 'triangle-list' },
    })

    this.compositePipelinePreview = device.createRenderPipeline({
      layout: compositePipelineLayout,
      vertex: {
        module: device.createShaderModule({ code: compositeShader }),
        entryPoint: 'vs',
      },
      fragment: {
        module: device.createShaderModule({ code: compositeShader }),
        entryPoint: 'fs',
        targets: [
          {
            format: presentationFormat,
            blend: {
              color: {
                srcFactor: 'one',
                dstFactor: 'one-minus-src-alpha',
                operation: 'add',
              },
              alpha: {
                srcFactor: 'one',
                dstFactor: 'one-minus-src-alpha',
                operation: 'add',
              },
            },
          },
        ],
      },
      primitive: { topology: 'triangle-list' },
    })

    this.erasePipeline = device.createRenderPipeline({
      layout: compositePipelineLayout,
      vertex: {
        module: device.createShaderModule({ code: compositeShader }),
        entryPoint: 'vs',
      },
      fragment: {
        module: device.createShaderModule({ code: compositeShader }),
        entryPoint: 'fs',
        targets: [
          {
            format: 'rgba8unorm',
            blend: {
              color: {
                srcFactor: 'zero',
                dstFactor: 'one-minus-src-alpha',
                operation: 'add',
              },
              alpha: {
                srcFactor: 'zero',
                dstFactor: 'one-minus-src-alpha',
                operation: 'add',
              },
            },
          },
        ],
      },
      primitive: { topology: 'triangle-list' },
    })

    this.erasePipelinePreview = device.createRenderPipeline({
      layout: compositePipelineLayout,
      vertex: {
        module: device.createShaderModule({ code: compositeShader }),
        entryPoint: 'vs',
      },
      fragment: {
        module: device.createShaderModule({ code: compositeShader }),
        entryPoint: 'fs',
        targets: [
          {
            format: presentationFormat,
            blend: {
              color: {
                srcFactor: 'zero',
                dstFactor: 'one-minus-src-alpha',
                operation: 'add',
              },
              alpha: {
                srcFactor: 'zero',
                dstFactor: 'one-minus-src-alpha',
                operation: 'add',
              },
            },
          },
        ],
      },
      primitive: { topology: 'triangle-list' },
    })

    this.readbackPipeline = device.createComputePipeline({
      layout: 'auto',
      compute: {
        module: device.createShaderModule({ code: readbackShader }),
        entryPoint: 'main',
      },
    })
  }

  public prepareStroke(width: number, height: number) {
    if (
      !this.currentStrokeTexture ||
      this.currentStrokeTexture.width !== width ||
      this.currentStrokeTexture.height !== height
    ) {
      if (this.currentStrokeTexture) this.currentStrokeTexture.destroy()
      this.currentStrokeTexture = this.device.createTexture({
        size: [width, height],
        format: 'rgba8unorm',
        usage:
          GPUTextureUsage.RENDER_ATTACHMENT |
          GPUTextureUsage.TEXTURE_BINDING |
          GPUTextureUsage.COPY_SRC,
      })
      this.currentStrokeView = this.currentStrokeTexture.createView()

      this.compositeTextureBindGroup = null
      this.previewTextureBindGroup = null
      if (this.lastReadbackTexture === this.currentStrokeTexture) {
        this.readbackBindGroup = null
        this.lastReadbackTexture = null
      }
    }

    const encoder = this.device.createCommandEncoder()
    const pass = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: this.currentStrokeView!,
          loadOp: 'clear',
          clearValue: { r: 0, g: 0, b: 0, a: 0 },
          storeOp: 'store',
        },
      ],
    })
    pass.end()
    this.device.queue.submit([encoder.finish()])
  }

  public renderStrokeToAccumulator(
    points: (Point2D & { pressure: number })[],
    settings: Size2D & {
      size: number
      coverage: number
      hardness: number
      color: [number, number, number]
      brushShape: number
    },
  ) {
    if (!this.currentStrokeView) return

    this.renderStrokeInternal(
      this.currentStrokeView,
      this.accumulatePipeline,
      points,
      { ...settings, opacity: settings.coverage },
    )
  }

  public compositeStroke(
    targetView: GPUTextureView,
    settings: {
      opacity: number
      color: [number, number, number]
      hardness: number
      screenSize: [number, number]
      brushShape: number
      isErasing?: boolean
    },
  ) {
    if (!this.currentStrokeTexture) return

    const buffer = new ArrayBuffer(UNIFORM_BYTES_ALIGNED_TO_16)
    const f32 = new Float32Array(buffer)
    const u32 = new Uint32Array(buffer)

    f32[0] = settings.color[0]
    f32[1] = settings.color[1]
    f32[2] = settings.color[2]
    f32[3] = settings.opacity
    f32[4] = settings.hardness
    f32[UNIFORM_PADDING_F32_SLOT] = 0
    f32[6] = settings.screenSize[0]
    f32[7] = settings.screenSize[1]
    u32[8] = settings.brushShape
    this.device.queue.writeBuffer(this.uniformBuffer, 0, buffer)

    const encoder = this.device.createCommandEncoder()

    const pipeline = settings.isErasing
      ? this.erasePipeline
      : this.compositePipeline

    if (!this.compositeTextureBindGroup) {
      this.compositeTextureBindGroup = this.device.createBindGroup({
        layout: this.textureBindGroupLayout,
        entries: [
          { binding: 0, resource: this.currentStrokeTexture.createView() },
        ],
      })
    }

    const pass = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: targetView,
          loadOp: 'load',
          storeOp: 'store',
        },
      ],
    })

    pass.setPipeline(pipeline)
    pass.setBindGroup(0, this.compositeTextureBindGroup)
    pass.setBindGroup(1, this.mainUniformBindGroup)
    pass.draw(3)
    pass.end()

    this.device.queue.submit([encoder.finish()])
  }

  public renderStroke(
    targetView: GPUTextureView,
    points: (Point2D & { pressure: number })[],
    settings: Size2D & {
      size: number
      opacity: number
      hardness: number
      color: [number, number, number]
      brushShape: number
    },
  ) {
    this.renderStrokeInternal(targetView, this.renderPipeline, points, settings)
  }

  private renderStrokeInternal(
    targetView: GPUTextureView,
    pipeline: GPURenderPipeline,
    points: (Point2D & { pressure: number })[],
    settings: Size2D & {
      size: number
      opacity: number
      hardness: number
      color: [number, number, number]
      brushShape: number
    },
  ) {
    if (points.length === 0) return

    const buffer = new ArrayBuffer(UNIFORM_BYTES_ALIGNED_TO_16)
    const f32 = new Float32Array(buffer)
    const u32 = new Uint32Array(buffer)

    f32[0] = settings.color[0]
    f32[1] = settings.color[1]
    f32[2] = settings.color[2]
    f32[3] = settings.opacity
    f32[4] = settings.hardness
    f32[UNIFORM_PADDING_F32_SLOT] = 0
    f32[6] = settings.width
    f32[7] = settings.height
    u32[8] = settings.brushShape
    this.device.queue.writeBuffer(this.uniformBuffer, 0, buffer)

    let processedPoints = 0
    while (processedPoints < points.length) {
      const batchSize = Math.min(points.length - processedPoints, MAX_STROKES)
      const iData = new Float32Array(batchSize * 4)

      for (let i = 0; i < batchSize; i++) {
        const p = points[processedPoints + i]
        iData[i * 4 + 0] = p.x
        iData[i * 4 + 1] = p.y
        iData[i * 4 + 2] = settings.size
        iData[i * 4 + 3] = p.pressure
      }

      this.device.queue.writeBuffer(this.instanceBuffer, 0, iData)

      const encoder = this.device.createCommandEncoder()
      const pass = encoder.beginRenderPass({
        colorAttachments: [
          {
            view: targetView,
            loadOp: 'load',
            storeOp: 'store',
          },
        ],
      })

      pass.setPipeline(pipeline)
      pass.setBindGroup(0, this.mainUniformBindGroup)
      pass.setVertexBuffer(0, this.quadVertexBuffer)
      pass.setVertexBuffer(1, this.instanceBuffer)
      pass.setIndexBuffer(this.indexBuffer, 'uint16')
      pass.drawIndexed(6, batchSize)
      pass.end()

      this.device.queue.submit([encoder.finish()])

      processedPoints += batchSize
    }
  }

  public blitToCanvas(
    destinationCtx: GPUCanvasContext,
    settings: {
      opacity: number
      color: [number, number, number]
      hardness: number
      screenSize: [number, number]
      brushShape: number
      isErasing?: boolean
    },
    backgroundTexture?: GPUTexture,
  ) {
    const encoder = this.device.createCommandEncoder()
    const destView = destinationCtx.getCurrentTexture().createView()

    if (backgroundTexture) {
      if (
        this.lastBackgroundTexture !== backgroundTexture ||
        !this.backgroundBindGroup
      ) {
        this.backgroundBindGroup = this.device.createBindGroup({
          layout: this.textureBindGroupLayout,
          entries: [{ binding: 0, resource: backgroundTexture.createView() }],
        })
        this.lastBackgroundTexture = backgroundTexture
      }

      const pass = encoder.beginRenderPass({
        colorAttachments: [
          {
            view: destView,
            loadOp: 'clear',
            clearValue: { r: 0, g: 0, b: 0, a: 0 },
            storeOp: 'store',
          },
        ],
      })
      pass.setPipeline(this.blitPipeline)
      pass.setBindGroup(0, this.backgroundBindGroup)
      pass.draw(3)
      pass.end()
    } else {
      const clearPass = encoder.beginRenderPass({
        colorAttachments: [
          {
            view: destView,
            loadOp: 'clear',
            clearValue: { r: 0, g: 0, b: 0, a: 0 },
            storeOp: 'store',
          },
        ],
      })
      clearPass.end()
    }

    if (this.currentStrokeTexture) {
      const buffer = new ArrayBuffer(UNIFORM_BYTES_ALIGNED_TO_16)
      const f32 = new Float32Array(buffer)
      const u32 = new Uint32Array(buffer)

      f32[0] = settings.color[0]
      f32[1] = settings.color[1]
      f32[2] = settings.color[2]
      f32[3] = settings.opacity
      f32[4] = settings.hardness
      f32[UNIFORM_PADDING_F32_SLOT] = 0
      f32[6] = settings.screenSize[0]
      f32[7] = settings.screenSize[1]
      u32[8] = settings.brushShape
      this.device.queue.writeBuffer(this.uniformBuffer, 0, buffer)

      const pipeline = settings.isErasing
        ? this.erasePipelinePreview
        : this.compositePipelinePreview

      if (!this.previewTextureBindGroup) {
        this.previewTextureBindGroup = this.device.createBindGroup({
          layout: this.textureBindGroupLayout,
          entries: [
            { binding: 0, resource: this.currentStrokeTexture.createView() },
          ],
        })
      }

      const passStroke = encoder.beginRenderPass({
        colorAttachments: [
          {
            view: destView,
            loadOp: 'load',
            storeOp: 'store',
          },
        ],
      })
      passStroke.setPipeline(pipeline)
      passStroke.setBindGroup(0, this.previewTextureBindGroup)
      passStroke.setBindGroup(1, this.mainUniformBindGroup)
      passStroke.draw(3)
      passStroke.end()
    }

    this.device.queue.submit([encoder.finish()])
  }

  public clearPreview(destinationCtx: GPUCanvasContext) {
    const encoder = this.device.createCommandEncoder()
    const pass = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: destinationCtx.getCurrentTexture().createView(),
          loadOp: 'clear',
          clearValue: { r: 0, g: 0, b: 0, a: 0 },
          storeOp: 'store',
        },
      ],
    })
    pass.end()
    this.device.queue.submit([encoder.finish()])
  }

  public prepareReadback(texture: GPUTexture, outputBuffer: GPUBuffer) {
    if (
      this.lastReadbackTexture !== texture ||
      this.lastReadbackBuffer !== outputBuffer ||
      !this.readbackBindGroup
    ) {
      this.readbackBindGroup = this.device.createBindGroup({
        layout: this.readbackPipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: texture.createView() },
          { binding: 1, resource: { buffer: outputBuffer } },
        ],
      })
      this.lastReadbackTexture = texture
      this.lastReadbackBuffer = outputBuffer
    }

    const encoder = this.device.createCommandEncoder()
    const pass = encoder.beginComputePass()
    pass.setPipeline(this.readbackPipeline)
    pass.setBindGroup(0, this.readbackBindGroup)

    const width = texture.width
    const height = texture.height
    pass.dispatchWorkgroups(
      Math.ceil(width / READBACK_WORKGROUP_EDGE),
      Math.ceil(height / READBACK_WORKGROUP_EDGE),
    )
    pass.end()

    this.device.queue.submit([encoder.finish()])
  }

  public destroy() {
    this.quadVertexBuffer.destroy()
    this.indexBuffer.destroy()
    this.instanceBuffer.destroy()
    this.uniformBuffer.destroy()
    if (this.currentStrokeTexture) this.currentStrokeTexture.destroy()

    this.compositeTextureBindGroup = null
    this.previewTextureBindGroup = null
    this.readbackBindGroup = null
    this.backgroundBindGroup = null
    this.lastReadbackTexture = null
    this.lastReadbackBuffer = null
    this.lastBackgroundTexture = null
  }
}
