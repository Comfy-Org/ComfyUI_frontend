import { throwIfAborted } from '@comfyorg/api-client/abortSignal'
import axios from 'axios'

import bottleSketch from '@/prototypes/des1417/assets/bottle-sketch.webp'
import productShotImage from '@/prototypes/des1417/assets/product-shot.webp'
import objectInfoJson from '@/prototypes/des1417/fixtures/objectInfo.json'
import poster from '@/prototypes/des1417/fixtures/poster.json'
import productShot from '@/prototypes/des1417/fixtures/productShot.json'
import upscale from '@/prototypes/des1417/fixtures/upscale.json'

import type { NodeInfo, Prompt } from './validatePrompt'
import { outputNodes, runOrder, validatePrompt } from './validatePrompt'

const objectInfo = objectInfoJson as unknown as Record<string, NodeInfo>

const IMAGES: Record<string, string> = {
  'bottle-sketch.png': bottleSketch,
  'product-shot.png': productShotImage,
}

const NODE_MS = 450
const LOADER_MS = 900
const SLOW_LOADER_MS = 7000
const STEP_MS = 320
const MIN_WAIT_MS = 16

export interface RunProgress {
  jobId: string
  nodeType: string
  nodeId: string
  step?: number
  steps?: number
  startedAt: number
}

interface Job {
  id: string
  status: 'in_progress' | 'completed' | 'cancelled'
  create_time: number
  execution_start_time: number
  execution_end_time?: number
  outputs_count: number
  preview_output?: object
  outputs: Record<string, object>
  workflow_id?: string
  workflow: object
}

const brokenUpscale = JSON.stringify({
  ...upscale,
  id: 'd1417000-0000-4000-8000-000000000006',
})
  .replace('product-shot.png', 'bottle-front.png')
  .replace('4x-UltraSharp.pth', '4x_foolhardy_Remacri.pth')

const portrait = (id: string, guidance: number) =>
  JSON.stringify({ ...poster, id }).replace(
    '"widgets_values":[3.5]',
    `"widgets_values":[${guidance}]`,
  )
const studioPortrait = portrait('d1417000-0000-4000-8000-000000000007', 2.5)
const outdoorPortrait = portrait('d1417000-0000-4000-8000-000000000008', 4.5)

type StoredFile = { body: string; modified: number }

const defaultSettings = {
  'Comfy.TutorialCompleted': true,
  'Comfy.Locale': 'en',
  'Comfy.InstalledVersion': '1.36.0',
  'Comfy.UseNewMenu': 'Top',
  'Comfy.VueNodes.Enabled': true,
  'Comfy.Minimap.Visible': false,
  'Comfy.RightSidePanel.IsOpen': false,
  'Comfy.Workflow.Persist': false,
  'Comfy.Workflow.AutoSave': 'off',
  'Comfy.Notification.ShowVersionUpdates': false,
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

async function darkened(source: string): Promise<string> {
  const image = new Image()
  await new Promise((resolve) => {
    image.onload = resolve
    image.src = source
  })
  const canvas = document.createElement('canvas')
  canvas.width = image.naturalWidth
  canvas.height = image.naturalHeight
  const context = canvas.getContext('2d')
  if (!context) return source
  context.filter = 'brightness(0.45)'
  context.drawImage(image, 0, 0)
  return canvas.toDataURL('image/webp')
}

function createFakeServer() {
  let sockets: FakeSocket[] = []
  let settings: Record<string, unknown> = {}
  let files = new Map<string, StoredFile>()
  let jobs: Job[] = []
  let images: string[] = []
  let loadsSlowly = false
  let progress: RunProgress | null = null
  let interrupted = false
  const isInterrupted = () => interrupted
  let speed = 1
  const unhandled = new Set<string>()

  function reset(theme?: string) {
    interrupted = true
    settings = {
      ...defaultSettings,
      ...(theme && { 'Comfy.ColorPalette': theme }),
    }
    const modified = Date.now() / 1000
    files = new Map([
      [
        'workflows/Product shot.json',
        { body: JSON.stringify(productShot), modified },
      ],
      ['workflows/Poster.json', { body: JSON.stringify(poster), modified }],
      ['workflows/Upscale bottle.json', { body: brokenUpscale, modified }],
      [
        'workflows/Upscale 4x.json',
        { body: JSON.stringify(upscale), modified },
      ],
      ['workflows/Studio/Portrait.json', { body: studioPortrait, modified }],
      ['workflows/Outdoor/Portrait.json', { body: outdoorPortrait, modified }],
    ])
    jobs = []
    progress = null
  }

  function send(type: string, data: object) {
    for (const socket of sockets) socket.receive({ type, data })
  }

  function sendStatus() {
    const remaining = jobs.filter((job) => job.status === 'in_progress').length
    send('status', {
      status: { exec_info: { queue_remaining: remaining } },
    })
  }

  async function wait(ms: number) {
    if (ms / speed < MIN_WAIT_MS) return
    const end = performance.now() + ms / speed
    while (!interrupted && performance.now() < end)
      await new Promise((resolve) => setTimeout(resolve, 40))
  }

  async function run(job: Job, prompt: Prompt) {
    const base = {
      prompt_id: job.id,
      ...(job.workflow_id && { workflow_id: job.workflow_id }),
    }
    const order = runOrder(prompt, objectInfo)
    const done: string[] = []
    const report = (id: string, value: number, max: number) => {
      const state = (node: string, v: number, m: number, s: string) => ({
        value: v,
        max: m,
        state: s,
        node_id: node,
        display_node_id: node,
        real_node_id: node,
        prompt_id: job.id,
      })
      send('progress_state', {
        ...base,
        nodes: {
          ...Object.fromEntries(
            done.map((n) => [n, state(n, 1, 1, 'finished')]),
          ),
          [id]: state(id, value, max, 'running'),
        },
      })
    }

    interrupted = false
    sendStatus()
    send('execution_start', { ...base, timestamp: Date.now() })
    for (const id of order) {
      const { class_type: nodeType, inputs } = prompt[id]
      progress = {
        jobId: job.id,
        nodeId: id,
        nodeType,
        startedAt: job.execution_start_time,
      }
      send('executing', { ...base, node: id, display_node: id })
      if (nodeType === 'KSampler') {
        const steps = Number(inputs.steps)
        for (let step = 1; step <= steps && !isInterrupted(); step++) {
          progress = { ...progress, step, steps }
          report(id, step, steps)
          send('progress', { ...base, value: step, max: steps, node: id })
          await wait(STEP_MS)
        }
      } else {
        report(id, 0, 1)
        const isSlow = loadsSlowly && nodeType === 'UNETLoader'
        await wait(
          isSlow
            ? SLOW_LOADER_MS
            : nodeType.includes('Loader')
              ? LOADER_MS
              : NODE_MS,
        )
      }
      if (isInterrupted()) {
        progress = null
        job.status = 'cancelled'
        job.execution_end_time = Date.now()
        send('execution_interrupted', {
          ...base,
          timestamp: Date.now(),
          node_id: id,
          node_type: nodeType,
          executed: done,
        })
        send('executing', { ...base, node: null })
        sendStatus()
        return
      }
      done.push(id)
      if (outputNodes(prompt, objectInfo).includes(id)) {
        const filename = `${inputs.filename_prefix ?? 'ComfyUI'}_${String(jobs.length).padStart(5, '0')}_.png`
        IMAGES[filename] =
          images[Math.min(jobs.length, images.length) - 1] ?? productShotImage
        const image = { filename, subfolder: '', type: 'output' }
        job.outputs[id] = { images: [image] }
        job.outputs_count = 1
        job.preview_output = { ...image, nodeId: id, mediaType: 'images' }
        send('executed', {
          ...base,
          node: id,
          display_node: id,
          output: { images: [image] },
        })
      }
    }
    progress = null
    job.status = 'completed'
    job.execution_end_time = Date.now()
    send('execution_success', { ...base, timestamp: Date.now() })
    send('executing', { ...base, node: null })
    sendStatus()
  }

  function queuePrompt(body: {
    prompt: Prompt
    prompt_id?: string
    workflow_metadata?: { workflow_id?: string }
    extra_data?: { extra_pnginfo?: { workflow?: object } }
  }): Response {
    const node_errors = validatePrompt(body.prompt, objectInfo)
    if (Object.keys(node_errors).length > 0)
      return json(
        {
          error: {
            type: 'prompt_outputs_failed_validation',
            message: 'Prompt outputs failed validation',
            details: '',
            extra_info: {},
          },
          node_errors,
        },
        400,
      )
    const job: Job = {
      id: body.prompt_id ?? crypto.randomUUID(),
      status: 'in_progress',
      create_time: Date.now(),
      execution_start_time: Date.now(),
      outputs_count: 0,
      outputs: {},
      workflow_id: body.workflow_metadata?.workflow_id,
      workflow: { extra_data: body.extra_data, prompt: body.prompt },
    }
    jobs.unshift(job)
    setTimeout(() => void run(job, body.prompt), 120)
    return json({ prompt_id: job.id, number: jobs.length, node_errors: {} })
  }

  function listJobs(params: URLSearchParams): Response {
    const wanted = params.get('status')?.split(',')
    const found = jobs.filter((job) => !wanted || wanted.includes(job.status))
    const offset = Number(params.get('offset') ?? 0)
    const limit = Number(params.get('limit') ?? 200)
    return json({
      jobs: found
        .slice(offset, offset + limit)
        .map(({ outputs: _outputs, workflow: _workflow, ...job }) => job),
      pagination: { offset, limit, total: found.length, has_more: false },
    })
  }

  function userData(
    method: string,
    path: string,
    params: URLSearchParams,
    body: string,
  ): Response {
    const fileInfo = (name: string, { body, modified }: StoredFile) => ({
      path: name,
      size: body.length,
      modified,
      created: modified,
    })
    if (path === '') {
      const dir = `${params.get('dir') ?? ''}/`
      return json(
        [...files]
          .filter(([name]) => name.startsWith(dir))
          .map(([name, file]) => fileInfo(name.slice(dir.length), file)),
      )
    }
    const [source, target] = path
      .slice(1)
      .split('/move/')
      .map((part) => decodeURIComponent(part))
    const file = files.get(source)
    if (target && file) {
      files.delete(source)
      files.set(target, file)
      return json(fileInfo(target, file))
    }
    if (method === 'POST') {
      const stored = { body, modified: Date.now() / 1000 }
      files.set(source, stored)
      return json(fileInfo(source, stored))
    }
    if (!file) return new Response(null, { status: 404 })
    if (method === 'DELETE') {
      files.delete(source)
      return new Response(null, { status: 204 })
    }
    return new Response(file.body, {
      headers: { 'Content-Type': 'application/json' },
    })
  }

  function respond(method: string, url: URL, body: string): Response {
    const path = url.pathname.replace(/^\/api(?=\/)/, '')
    const [, root, ...rest] = path.split('/')
    if (root === 'userdata')
      return userData(
        method,
        path.slice('/userdata'.length),
        url.searchParams,
        body,
      )
    if (root === 'settings') {
      if (method === 'POST') {
        const parsed: unknown = JSON.parse(body)
        if (rest[0]) settings[decodeURIComponent(rest[0])] = parsed
        else Object.assign(settings, parsed)
        return json({})
      }
      return json(rest[0] ? (settings[rest[0]] ?? null) : settings)
    }
    if (root === 'jobs') {
      if (rest[0] === 'cancel') {
        interrupted = true
        return json({})
      }
      if (!rest[0]) return listJobs(url.searchParams)
      const job = jobs.find(({ id }) => id === rest[0])
      return job ? json(job) : json({}, 404)
    }
    switch (path) {
      case '/users':
        return json({ storage: 'server', migrated: true })
      case '/object_info':
        return json(objectInfo)
      case '/prompt':
        return method === 'POST'
          ? queuePrompt(JSON.parse(body))
          : json({ exec_info: { queue_remaining: progress ? 1 : 0 } })
      case '/interrupt':
        interrupted = true
        return json({})
      case '/queue':
        if (method === 'POST') return json({})
        return json({ queue_running: [], queue_pending: [] })
      case '/system_stats':
        return json({
          system: {
            os: 'darwin',
            comfyui_version: '0.6.0',
            pytorch_version: '2.9.0',
            python_version: '3.13.0',
            embedded_python: false,
            argv: [],
            ram_total: 68719476736,
            ram_free: 34359738368,
          },
          devices: [],
        })
      case '/features':
        return json({})
      case '/extensions':
      case '/embeddings':
      case '/experiment/models':
      case '/node_replacements':
        return json(path === '/node_replacements' ? {} : [])
      case '/internal/files/input':
        return json(['bottle-sketch.png', 'product-shot.png'])
      case '/internal/files/output':
        return json([])
      case '/internal/logs/raw':
        return json({ size: { cols: 80, row: 24 }, entries: [] })
      case '/internal/folder_paths':
      case '/history':
      case '/i18n':
      case '/global_subgraphs':
      case '/workflow_templates':
      case '/free':
        return json({})
    }
    if (path.startsWith('/templates/')) return json([])
    if (path.startsWith('/experiment/models/')) return json([])
    unhandled.add(`${method} ${path}`)
    return json({}, 404)
  }

  class FakeSocket extends EventTarget {
    static readonly CONNECTING = 0
    static readonly OPEN = 1
    static readonly CLOSING = 2
    static readonly CLOSED = 3
    readyState = FakeSocket.CONNECTING
    binaryType = 'arraybuffer'

    constructor() {
      super()
      sockets.push(this)
      setTimeout(() => {
        this.readyState = FakeSocket.OPEN
        this.dispatchEvent(new Event('open'))
        this.receive({
          type: 'status',
          data: {
            status: { exec_info: { queue_remaining: 0 } },
            sid: 'des-1417',
          },
        })
        this.receive({
          type: 'feature_flags',
          data: {},
        })
      })
    }

    receive(message: object) {
      this.dispatchEvent(
        new MessageEvent('message', { data: JSON.stringify(message) }),
      )
    }

    send() {}

    close() {
      this.readyState = FakeSocket.CLOSED
      sockets = sockets.filter((socket) => socket !== this)
    }
  }

  function imageFor(route: string): string | undefined {
    const url = new URL(route, location.origin)
    if (!/^(\/api)?\/view$/.test(url.pathname)) return undefined
    const image = IMAGES[url.searchParams.get('filename') ?? '']
    return image && `${image}#`
  }

  function install() {
    const realFetch = window.fetch.bind(window)
    window.fetch = async (input, init) => {
      const request = new Request(input, init)
      const url = new URL(request.url)
      if (url.protocol === 'blob:' || url.protocol === 'data:')
        return realFetch(input, init)
      if (url.origin !== location.origin) return json({}, 503)
      const isServerRoute =
        /^\/(api|internal|templates|workflow_templates|extensions)(\/|$)/.test(
          url.pathname,
        )
      if (!isServerRoute) return realFetch(input, init)
      throwIfAborted(request.signal)
      const image = imageFor(url.pathname + url.search)
      if (image) return realFetch(image)
      const body = request.method === 'GET' ? '' : await request.text()
      return respond(request.method, url, body)
    }
    axios.defaults.adapter = 'fetch'

    const RealWebSocket = window.WebSocket
    window.WebSocket = new Proxy(RealWebSocket, {
      construct: (target, args: [string, string?]) =>
        new URL(args[0]).pathname === '/ws'
          ? new FakeSocket()
          : Reflect.construct(target, args),
    })
  }

  reset()

  return {
    install,
    reset,
    unhandled,
    progress: () => progress,
    lastJob: () => jobs.at(0),
    setSpeed: (value: number) => {
      speed = value
    },
    setLoadsSlowly: (value: boolean) => {
      loadsSlowly = value
    },
    async setImages(looks: ('dark' | 'normal')[]) {
      const dark = looks.includes('dark')
        ? await darkened(productShotImage)
        : ''
      images = looks.map((look) => (look === 'dark' ? dark : productShotImage))
    },
    imageFor,
  }
}

export const fakeServer = createFakeServer()
