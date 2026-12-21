import fs from 'node:fs'
import path from 'node:path'

import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { zComfyNodeDef } from '@comfyorg/object-info-parser/schemas/nodeDefSchema'
import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import { decodePngBuffer } from '@e2e/fixtures/helpers/decodedImage'
import { drawingFound, hookDrawing } from '@e2e/fixtures/helpers/hookDrawing'
import { legacyWidgetRow } from '@e2e/fixtures/helpers/legacyWidgetRow'
import {
  bodyClickPoint,
  differingPixels,
  probeEachTarget,
  responseClip,
  surveyUntilRemoved,
  timed,
  unavailableProbe,
  viewportClip,
} from '@e2e/fixtures/helpers/nodes2SurveySteps'
import { TestIds } from '@e2e/fixtures/selectors'
import type {
  ClientBox,
  ElapsedMs,
  LayoutData,
  NodeMeasure,
  ProbeOutcome,
  ProbeTarget,
  WidgetMeasure,
} from '@e2e/reporters/nodes2Acceptance/layout'
import {
  BODY_POINT_SKIPPED,
  NODE_BODY,
} from '@e2e/reporters/nodes2Acceptance/layout'
import { REPORT_DIR } from '@e2e/reporters/nodes2Acceptance/reportDir'
import { writeReportFile } from '@e2e/reporters/nodes2Acceptance/reportFiles'
import type { Page, Request } from '@playwright/test'
import { mapValues } from 'es-toolkit'
import { z } from 'zod'

export type SurveyRenderer = 'classic' | 'nodes2'

const DRAW_HOOKS = ['onDrawForeground', 'onDrawBackground'] as const

const NODE_ORIGIN = [80, 120] as const
const SETUP_TIMER_MAX_DELAY_MS = 1_000
const IMAGE_PADDING = 16
const POPUP_SELECTOR = [
  '.litecontextmenu',
  '.graphdialog',
  '.comfy-modal',
  'dialog[open]',
  '[role="dialog"]',
  '[role="menu"]',
  '[role="listbox"]',
].join(',')

type NodeState = Record<string, string>

const surveyUsesVueNodes = (comfyPage: ComfyPage) =>
  comfyPage.page.evaluate(() =>
    Boolean(window.app!.extensionManager.setting.get('Comfy.VueNodes.Enabled')),
  )

export async function packNodeTypes(
  comfyPage: ComfyPage,
  directory: string,
  frontendNodeTypes: readonly string[],
): Promise<string[]> {
  const response = await comfyPage.request.get(
    `${comfyPage.url}/api/object_info`,
  )
  const objectInfo = z
    .record(z.string(), zComfyNodeDef.pick({ python_module: true }))
    .parse(await response.json())
  const module = `custom_nodes.${directory}`
  const serverTypes = Object.entries(objectInfo)
    .filter(
      ([, info]) =>
        info.python_module === module ||
        info.python_module.startsWith(`${module}.`),
    )
    .map(([type]) => type)
  const candidates = [...new Set([...serverTypes, ...frontendNodeTypes])]
  return comfyPage.page.evaluate(
    (types) =>
      types.filter((type) => type in window.LiteGraph!.registered_node_types),
    candidates,
  )
}

async function isNodeElementVisible(comfyPage: ComfyPage, id: NodeId) {
  try {
    await comfyPage.vueNodes
      .getNodeLocator(id)
      .waitFor({ state: 'visible', timeout: 5_000 })
    return true
  } catch {
    return false
  }
}

/** Describes every open popup and full-screen layer; removes the layers when asked. */
const pagePopups = (comfyPage: ComfyPage, removeLayers: boolean) =>
  comfyPage.page.evaluate(
    ({ selector, removeLayers }) => {
      const describe = (element: HTMLElement) =>
        [
          element.tagName.toLowerCase(),
          element.getAttribute('role') &&
            `role=${element.getAttribute('role')}`,
          element.className && `class="${element.className.slice(0, 60)}"`,
          `"${element.innerText.replace(/\s+/g, ' ').trim().slice(0, 80)}"`,
        ]
          .filter(Boolean)
          .join(' ')
      const covering = new Set<HTMLElement>()
      const area = window.innerWidth * window.innerHeight
      for (const element of document.elementsFromPoint(
        window.innerWidth / 2,
        window.innerHeight / 2,
      )) {
        if (!(element instanceof HTMLElement)) continue
        if (element.parentElement !== document.body) continue
        const renderedByApp =
          element.id === 'vue-app' ||
          element.getAttribute('role') === 'dialog' ||
          element.getAttributeNames().some((name) => name.startsWith('data-v-'))
        const { width, height } = element.getBoundingClientRect()
        if (
          !renderedByApp &&
          getComputedStyle(element).position === 'fixed' &&
          width * height >= area / 2 &&
          !element.contains(window.app!.canvas.canvas)
        )
          covering.add(element)
      }
      const layers = [...covering].map(
        (element) => `layer ${describe(element)}`,
      )
      if (removeLayers) for (const element of covering) element.remove()
      return [
        ...layers,
        ...[...document.querySelectorAll<HTMLElement>(selector)]
          .filter((element) => element.checkVisibility())
          .map(describe),
      ]
    },
    { selector: POPUP_SELECTOR, removeLayers },
  )

const SETTLE_TIMEOUT_MS = 5_000
const UNSETTLED_RESOURCES = new Set(['media', 'eventsource'])

function trackRequests(page: Page): () => Promise<string[]> {
  const open = new Set<Request>()
  let onSettled = () => {}
  const start = (request: Request) => {
    if (!UNSETTLED_RESOURCES.has(request.resourceType())) open.add(request)
  }
  const end = (request: Request) => {
    open.delete(request)
    if (open.size === 0) onSettled()
  }
  page.on('request', start)
  page.on('requestfinished', end)
  page.on('requestfailed', end)
  return async () => {
    page.off('request', start)
    let timer: ReturnType<typeof setTimeout> | undefined
    await Promise.race([
      new Promise<void>((resolve) => {
        onSettled = resolve
        if (open.size === 0) resolve()
      }),
      new Promise((resolve) => {
        timer = setTimeout(resolve, SETTLE_TIMEOUT_MS)
      }),
    ])
    clearTimeout(timer)
    page.off('requestfinished', end)
    page.off('requestfailed', end)
    return [...open].map((request) => request.url())
  }
}

interface PlacementNotes {
  onSettleCapped?: (urls: string[]) => void
  elapsedMs?: ElapsedMs
}

async function clearBeforePlacement(comfyPage: ComfyPage) {
  for (const page of comfyPage.page.context().pages())
    if (page !== comfyPage.page) await page.close()
  await comfyPage.page.keyboard.press('Escape')
  await pagePopups(comfyPage, true)
  const viewport = comfyPage.page.viewportSize()!
  await comfyPage.page.mouse.move(viewport.width - 100, viewport.height / 2)
}

async function settlePlacement(
  comfyPage: ComfyPage,
  type: string,
  settleRequests: () => Promise<string[]>,
  onSettleCapped?: (urls: string[]) => void,
) {
  const pending = await settleRequests()
  if (pending.length > 0) {
    console.warn(
      `layout survey ${type}: requests still open after ${SETTLE_TIMEOUT_MS} ms: ${pending.join(', ')}`,
    )
    onSettleCapped?.(pending)
  }
  await comfyPage.nextFrame()
  await comfyPage.nextFrame()
}

export async function placeSurveyNode(
  comfyPage: ComfyPage,
  type: string,
  { onSettleCapped, elapsedMs }: PlacementNotes = {},
): Promise<NodeId | null> {
  await timed(elapsedMs, 'create', () => clearBeforePlacement(comfyPage))
  const settleRequests = trackRequests(comfyPage.page)
  try {
    return await timed(elapsedMs, 'create', () =>
      addSurveyNode(comfyPage, type),
    )
  } finally {
    await timed(elapsedMs, 'settle', () =>
      settlePlacement(comfyPage, type, settleRequests, onSettleCapped),
    )
  }
}

async function addSurveyNode(
  comfyPage: ComfyPage,
  type: string,
): Promise<NodeId | null> {
  const id = await comfyPage.page.evaluate(
    async ({ type, origin, setupTimerMs, settleTimeoutMs }) => {
      const app = window.app!
      const lastNodeId = app.graph.state.lastNodeId
      app.graph.clear()
      app.graph.state.lastNodeId = lastNodeId
      app.canvas.ds.scale = 1
      app.canvas.ds.offset[0] = 0
      app.canvas.ds.offset[1] = 0
      const schedule = window.setTimeout
      const cancel = window.clearTimeout
      const settles = new Map<number, () => void>()
      const pending: Promise<void>[] = []
      window.setTimeout = ((
        handler: TimerHandler,
        delay?: number,
        ...args: unknown[]
      ) => {
        if (typeof handler !== 'function' || (delay ?? 0) > setupTimerMs)
          return schedule(handler, delay, ...args)
        let settle!: () => void
        pending.push(new Promise<void>((resolve) => (settle = resolve)))
        const timer = schedule(() => {
          try {
            handler(...args)
          } finally {
            settle()
          }
        }, delay)
        settles.set(timer, settle)
        return timer
      }) as typeof window.setTimeout
      window.clearTimeout = ((timer?: number) => {
        if (timer !== undefined) settles.get(timer)?.()
        cancel(timer)
      }) as typeof window.clearTimeout
      try {
        const node = window.LiteGraph!.createNode(type)
        if (!node) return null
        node.pos = [origin[0], origin[1]]
        app.graph.add(node)
        app.canvas.setDirty(true, true)
        return String(node.id)
      } catch {
        return null
      } finally {
        window.setTimeout = schedule
        await Promise.race([
          Promise.all(pending),
          new Promise((resolve) => schedule(resolve, settleTimeoutMs)),
        ])
        window.clearTimeout = cancel
      }
    },
    {
      type,
      origin: NODE_ORIGIN,
      setupTimerMs: SETUP_TIMER_MAX_DELAY_MS,
      settleTimeoutMs: SETTLE_TIMEOUT_MS,
    },
  )
  if (id === null) return null
  const nodeId = toNodeId(id)
  if (
    (await surveyUsesVueNodes(comfyPage)) &&
    !(await isNodeElementVisible(comfyPage, nodeId))
  )
    return null
  return nodeId
}

type PageMeasure = Pick<
  NodeMeasure,
  'rendered' | 'rect' | 'widgets' | 'overflow' | 'bodyInteractive'
>

async function measureInPage(
  comfyPage: ComfyPage,
  id: NodeId,
): Promise<PageMeasure> {
  return comfyPage.page.evaluate(
    ({ id, vue }) => {
      const app = window.app!
      const LiteGraph = window.LiteGraph!
      const node = app.graph.getNodeById(id)
      if (!node)
        return {
          rendered: false,
          rect: null,
          widgets: [],
          overflow: 0,
          bodyInteractive: false,
        }
      const boxOf = (element: Element) => {
        const { x, y, width, height } = element.getBoundingClientRect()
        return { x, y, width, height }
      }
      const clientBox = (
        left: number,
        top: number,
        width: number,
        height: number,
      ) => {
        const [x, y] = app.canvasPosToClientPos([left, top])
        return { x, y, width, height }
      }
      const nodeElement = vue
        ? document.querySelector(`[data-node-id="${CSS.escape(String(id))}"]`)
        : null
      const rect = nodeElement
        ? boxOf(nodeElement)
        : clientBox(
            node.pos[0],
            node.pos[1] - LiteGraph.NODE_TITLE_HEIGHT,
            node.size[0],
            node.size[1] + LiteGraph.NODE_TITLE_HEIGHT,
          )
      const inViewport = (x: number, y: number) =>
        x >= 0 && y >= 0 && x < window.innerWidth && y < window.innerHeight
      const widgets = (node.widgets ?? []).map((widget) => {
        const custom =
          typeof widget.draw === 'function' ||
          typeof widget.mouse === 'function'
        const packName: unknown = widget.name
        const shownInOwner =
          (typeof packName === 'string' && packName.startsWith('$$')) ||
          (node.widgets ?? []).some(
            (owner) =>
              owner !== widget && !!owner.linkedWidgets?.includes(widget),
          )
        const base = {
          name: widget.name,
          type: widget.type,
          custom,
          shownInOwner,
          coveredBy: null,
        }
        if (!vue) {
          const height =
            widget.computedHeight ??
            widget.computeSize?.(node.size[0])[1] ??
            LiteGraph.NODE_WIDGET_HEIGHT
          const top = widget.last_y
          const visible =
            node.isWidgetVisible(widget) &&
            height > 0 &&
            top !== undefined &&
            top < node.size[1]
          return {
            ...base,
            visible,
            reachable: visible ? true : null,
            rect: visible
              ? clientBox(node.pos[0], node.pos[1] + top, node.size[0], height)
              : null,
            clippedPixels: 0,
          }
        }
        const row = nodeElement?.querySelector(
          `[data-widget-name="${CSS.escape(widget.name)}"]`,
        )
        if (!row)
          return {
            ...base,
            visible: false,
            reachable: null,
            rect: null,
            clippedPixels: 0,
          }
        const box = boxOf(row)
        const centerX = box.x + box.width / 2
        const centerY = box.y + box.height / 2
        const insideNode =
          centerX >= rect.x &&
          centerX <= rect.x + rect.width &&
          centerY >= rect.y &&
          centerY <= rect.y + rect.height
        const visible =
          row.checkVisibility({
            opacityProperty: true,
            visibilityProperty: true,
          }) &&
          box.width >= 4 &&
          box.height >= 4 &&
          insideNode
        const hit = inViewport(centerX, centerY)
          ? document.elementFromPoint(centerX, centerY)
          : undefined
        const coveredByNode = !!hit?.closest('[data-node-id]')
        const reachable =
          !visible || !hit
            ? null
            : row.contains(hit) || (coveredByNode ? false : null)
        const describe = (element: Element) =>
          element.closest('[data-testid]')?.getAttribute('data-testid') ??
          `${element.tagName.toLowerCase()}.${[...element.classList].slice(0, 3).join('.')}`
        return {
          ...base,
          visible,
          reachable,
          coveredBy: reachable === false && hit ? describe(hit) : null,
          rect: box,
          clippedPixels: 0,
        }
      })
      const overflow = Math.max(
        0,
        ...widgets.flatMap(({ rect: row }) =>
          vue && row
            ? [
                row.y + row.height - (rect.y + rect.height),
                row.x + row.width - (rect.x + rect.width),
              ]
            : [],
        ),
      )
      return {
        rendered: true,
        rect,
        widgets,
        overflow,
        bodyInteractive: typeof node.onMouseDown === 'function',
      }
    },
    { id, vue: await surveyUsesVueNodes(comfyPage) },
  )
}

const CONTROL_SELECTOR = [
  'button',
  'input:not([type="hidden"])',
  'select',
  'textarea',
  'a[href]',
  '[role="button"]',
  '[role="checkbox"]',
  '[role="switch"]',
  '[role="tab"]',
  '[contenteditable="true"]',
].join(',')

/**
 * The visible controls inside each DOM widget, named the same way on both
 * renderers: inside the pack's element on classic, inside the widget's row
 * on Nodes 2.0. On classic, a widget whose element is itself the control,
 * such as a prompt textarea, has none and is probed along its row.
 */
const domWidgetControls = async (comfyPage: ComfyPage, id: NodeId) =>
  comfyPage.page.evaluate(
    ({ id, selector, vue }) => {
      const node = window.app!.graph.getNodeById(id)
      const nodeElement = document.querySelector(
        `[data-node-id="${CSS.escape(String(id))}"]`,
      )
      const controls: Record<string, { control: string; rect: ClientBox }[]> =
        {}
      const labelOf = (control: HTMLElement) =>
        (
          control.getAttribute('aria-label') ||
          (control.matches('input, select, textarea')
            ? control.getAttribute('placeholder')
            : control.innerText) ||
          control.title
        )
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 40)
      for (const widget of node?.widgets ?? []) {
        const element: unknown = Reflect.get(widget, 'element')
        if (!(element instanceof HTMLElement)) continue
        const root = vue
          ? nodeElement?.querySelector(
              `[data-widget-name="${CSS.escape(widget.name)}"]`,
            )
          : element
        if (!root) continue
        const named = new Map<string, number>()
        controls[widget.name] = [
          ...root.querySelectorAll<HTMLElement>(selector),
        ].flatMap((control) => {
          const { x, y, width, height } = control.getBoundingClientRect()
          const visible =
            control.checkVisibility({
              opacityProperty: true,
              visibilityProperty: true,
            }) &&
            width >= 4 &&
            height >= 4
          if (!visible) return []
          const label = labelOf(control)
          const name = `${control.tagName.toLowerCase()}${label ? ` "${label}"` : ''}`
          const count = (named.get(name) ?? 0) + 1
          named.set(name, count)
          return [
            {
              control: count > 1 ? `${name} (${count})` : name,
              rect: { x, y, width, height },
            },
          ]
        })
      }
      return controls
    },
    {
      id,
      selector: CONTROL_SELECTOR,
      vue: await surveyUsesVueNodes(comfyPage),
    },
  )

async function clippedPixelsByWidget(comfyPage: ComfyPage, id: NodeId) {
  return comfyPage.page.evaluate(
    ({ id, testIds }) => {
      const node = window.app!.graph.getNodeById(id)
      const nodeElement = document.querySelector(
        `[data-node-id="${CSS.escape(String(id))}"]`,
      )
      const padding = 400
      const result: Record<string, number> = {}
      const errors: string[] = []
      for (const widget of node?.widgets ?? []) {
        const draw = widget.draw
        const row = `[data-widget-name="${CSS.escape(widget.name)}"]`
        const strip = nodeElement?.querySelector<HTMLCanvasElement>(
          `${row} canvas[data-testid="${testIds.legacyCanvas}"]`,
        )
        const hitArea = nodeElement?.querySelector<HTMLElement>(
          `${row} [data-testid="${testIds.legacyHitArea}"]`,
        )
        if (typeof draw !== 'function' || !strip || !widget.triggerDraw)
          continue
        let drawArgs: Parameters<typeof draw> | undefined
        widget.draw = function (...args) {
          drawArgs = args
          return draw.apply(this, args)
        }
        try {
          widget.triggerDraw()
        } catch (error) {
          errors.push(
            `Widget ${widget.name} redraw unavailable: ${String(error)}`,
          )
          continue
        } finally {
          widget.draw = draw
        }
        if (!drawArgs) continue
        const [, owner, width, y, height] = drawArgs
        const band = hitArea ? hitArea.offsetHeight : strip.height / 2
        const probe = document.createElement('canvas')
        probe.width = Math.ceil(width) + padding * 2
        probe.height = Math.ceil(band) + padding * 2
        const context = probe.getContext('2d', { willReadFrequently: true })!
        context.translate(padding, padding + 1 - y)
        try {
          draw.call(widget, context, owner, width, y, height)
        } catch (error) {
          errors.push(
            `Widget ${widget.name} clipping unavailable: ${String(error)}`,
          )
          continue
        }
        const pixels = context.getImageData(
          0,
          0,
          probe.width,
          probe.height,
        ).data
        const spill = 2
        const shownX = spill + (hitArea ? -strip.offsetLeft : 0)
        const shownY = spill + (hitArea ? -strip.offsetTop : 0)
        const left = padding - shownX
        const right = padding + width + shownX
        const top = padding - shownY
        const bottom = padding + band + shownY
        let outside = 0
        for (let py = 0; py < probe.height; py++) {
          const rowInBand = py >= top && py < bottom
          for (let px = 0; px < probe.width; px++) {
            if (pixels[(py * probe.width + px) * 4 + 3] < 32) continue
            if (!rowInBand || px < left || px >= right) outside++
          }
        }
        result[widget.name] = outside
      }
      return { pixels: result, errors }
    },
    { id, testIds: TestIds.widgets },
  )
}

async function setDrawHooksEnabled(
  comfyPage: ComfyPage,
  id: NodeId,
  enabled: boolean,
) {
  await comfyPage.page.evaluate(
    ({ id, hooks, enabled }) => {
      const node = window.app!.graph.getNodeById(id)
      if (!node) return
      const saved = '__layoutSurveySavedHooks'
      if (!enabled) {
        Reflect.set(
          node,
          saved,
          hooks.map((hook) => Object.getOwnPropertyDescriptor(node, hook)),
        )
        for (const hook of hooks) Reflect.set(node, hook, () => undefined)
      } else {
        const descriptors: unknown = Reflect.get(node, saved)
        hooks.forEach((hook, index) => {
          const descriptor = Array.isArray(descriptors)
            ? descriptors[index]
            : undefined
          if (descriptor) Object.defineProperty(node, hook, descriptor)
          else Reflect.deleteProperty(node, hook)
        })
      }
      window.app!.canvas.setDirty(true, true)
    },
    { id, hooks: DRAW_HOOKS, enabled },
  )
  await comfyPage.nextFrame()
  await comfyPage.nextFrame()
}

const nodeInClip = (rect: ClientBox, clip: ClientBox): ClientBox => ({
  x: rect.x - clip.x,
  y: rect.y - clip.y,
  width: rect.width,
  height: rect.height,
})

async function classicHookDrawing(
  comfyPage: ComfyPage,
  id: NodeId,
  rect: ClientBox,
  clip: ClientBox,
  withHooks: Buffer,
) {
  await setDrawHooksEnabled(comfyPage, id, false)
  const withoutHooks = await comfyPage.page.screenshot({ clip })
  await setDrawHooksEnabled(comfyPage, id, true)
  return hookDrawing(
    decodePngBuffer(withHooks),
    decodePngBuffer(withoutHooks),
    nodeInClip(rect, clip),
  )
}

async function hookCallsDuringRedraw(comfyPage: ComfyPage, id: NodeId) {
  const wrapped = await comfyPage.page.evaluate(
    ({ id, hooks }) => {
      const node = window.app!.graph.getNodeById(id)
      if (!node) return false
      const counter = { calls: 0 }
      Reflect.set(window, '__layoutSurveyDrawCalls', counter)
      const nodeTypes = Object.values(window.LiteGraph!.registered_node_types)
      const sharedSource = (hook: string) => {
        const sources = new Map<string, number>()
        for (const nodeType of nodeTypes) {
          const source = String(Reflect.get(nodeType.prototype, hook))
          sources.set(source, (sources.get(source) ?? 0) + 1)
        }
        const [[source]] = [...sources].toSorted((a, b) => b[1] - a[1])
        return source
      }
      const drawsWhenCalled = (hook: string) => {
        const ctx = document.createElement('canvas').getContext('2d')!
        let drew = false
        const recording = new Proxy(ctx, {
          get(target, key) {
            const value: unknown = Reflect.get(target, key)
            if (typeof value !== 'function') return value
            return (...args: unknown[]) => {
              drew = true
              return value.apply(target, args)
            }
          },
          set(target, key, value) {
            drew = true
            return Reflect.set(target, key, value)
          },
        })
        try {
          const draw: unknown = Reflect.get(node, hook)
          if (typeof draw === 'function')
            Reflect.apply(draw, node, [recording, window.app!.canvas])
        } catch {
          return true
        }
        return drew
      }
      let wrappedAny = false
      for (const hook of hooks) {
        const original: unknown = Reflect.get(node, hook)
        if (typeof original !== 'function') continue
        if (String(original) === sharedSource(hook) && !drawsWhenCalled(hook))
          continue
        wrappedAny = true
        Reflect.set(node, hook, function (this: unknown, ...args: unknown[]) {
          counter.calls++
          return original.apply(this, args)
        })
      }
      window.app!.canvas.setDirty(true, true)
      return wrappedAny
    },
    { id, hooks: DRAW_HOOKS },
  )
  if (!wrapped) return null
  await comfyPage.nextFrame()
  await comfyPage.nextFrame()
  return comfyPage.page.evaluate(() => {
    const counter: unknown = Reflect.get(window, '__layoutSurveyDrawCalls')
    return counter && typeof counter === 'object' && 'calls' in counter
      ? Number(counter.calls)
      : null
  })
}

const imageClip = (comfyPage: ComfyPage, rect: ClientBox) =>
  viewportClip(rect, comfyPage.page.viewportSize()!, IMAGE_PADDING)

function saveImage(image: Buffer, relativePath: string) {
  const file = path.join(REPORT_DIR, relativePath)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, image)
  return relativePath
}

const NOT_RENDERED: NodeMeasure = {
  rendered: false,
  rect: null,
  widgets: [],
  overflow: 0,
  drawing: null,
  drawingFound: null,
  drawCalls: null,
  bodyInteractive: false,
  errors: [],
  image: null,
}

export async function measureSurveyNode(
  comfyPage: ComfyPage,
  id: NodeId,
  imagePath: string,
  errors: string[],
  classic?: NodeMeasure,
): Promise<NodeMeasure> {
  const measure = await measureInPage(comfyPage, id)
  const clip = measure.rect && imageClip(comfyPage, measure.rect)
  if (!measure.rendered || !measure.rect || !clip)
    return { ...NOT_RENDERED, ...measure, errors }
  const vue = await surveyUsesVueNodes(comfyPage)
  const clipped = vue
    ? await clippedPixelsByWidget(comfyPage, id)
    : { pixels: {}, errors: [] }
  const controls = await domWidgetControls(comfyPage, id)
  const widgets: WidgetMeasure[] = measure.widgets.map((widget) => ({
    ...widget,
    clippedPixels: clipped.pixels[widget.name] ?? 0,
    ...(controls[widget.name]?.length && {
      controls: controls[widget.name].map(({ control }) => control),
    }),
  }))
  const screenshot = await comfyPage.page.screenshot({ clip })
  const drawing = vue
    ? null
    : await classicHookDrawing(comfyPage, id, measure.rect, clip, screenshot)
  return {
    ...measure,
    widgets,
    drawing,
    drawingFound:
      vue && classic?.drawing
        ? drawingFound(
            decodePngBuffer(screenshot),
            nodeInClip(measure.rect, clip),
            classic.drawing,
          )
        : null,
    drawCalls: vue ? await hookCallsDuringRedraw(comfyPage, id) : null,
    errors: [...errors, ...clipped.errors],
    image: saveImage(screenshot, imagePath),
  }
}

async function nodeState(comfyPage: ComfyPage, id: NodeId): Promise<NodeState> {
  return comfyPage.page.evaluate((id): Record<string, string> => {
    const node = window.app!.graph.getNodeById(id)
    if (!node) return { node: 'removed' }
    const text = (value: unknown) => {
      try {
        const serializable =
          value !== undefined &&
          typeof value !== 'function' &&
          typeof value !== 'symbol'
        return serializable ? JSON.stringify(value) : String(value)
      } catch {
        return String(value)
      }
    }
    return {
      ...Object.fromEntries(
        (node.widgets ?? []).map((widget) => [
          `widget ${widget.name}`,
          text(widget.value),
        ]),
      ),
      ...Object.fromEntries(
        Object.entries(node.properties).map(([key, value]) => [
          `property ${key}`,
          text(value),
        ]),
      ),
      mode: String(node.mode),
      title: node.title,
      'input count': String(node.inputs.length),
      'output count': String(node.outputs.length),
      'widget count': String(node.widgets?.length ?? 0),
    }
  }, id)
}

const openPopups = async (comfyPage: ComfyPage) => [
  ...comfyPage.page
    .context()
    .pages()
    .filter((page) => page !== comfyPage.page)
    .map((page) => `page ${page.url()}`),
  ...(await pagePopups(comfyPage, false)),
]

function opened(before: readonly string[], after: readonly string[]) {
  const unmatched = [...before]
  return after.filter((popup) => {
    const index = unmatched.indexOf(popup)
    if (index === -1) return true
    unmatched.splice(index, 1)
    return false
  })
}

async function bodyRect(
  comfyPage: ComfyPage,
  id: NodeId,
  rect: ClientBox,
): Promise<ClientBox> {
  const titleHeight = await comfyPage.page.evaluate(
    ({ id, vue }) => {
      if (!vue) return window.LiteGraph!.NODE_TITLE_HEIGHT
      const header = document.querySelector(
        `[data-testid="node-header-${CSS.escape(String(id))}"]`,
      )
      return header ? header.getBoundingClientRect().height : 0
    },
    { id, vue: await surveyUsesVueNodes(comfyPage) },
  )
  return {
    x: rect.x,
    y: rect.y + titleHeight,
    width: rect.width,
    height: rect.height - titleHeight,
  }
}

async function targetRect(
  comfyPage: ComfyPage,
  id: NodeId,
  { target: widget, control }: ProbeTarget,
): Promise<ClientBox | null> {
  if (control)
    return (
      (await domWidgetControls(comfyPage, id))[widget]?.find(
        (candidate) => candidate.control === control,
      )?.rect ?? null
    )
  const measure = await measureInPage(comfyPage, id)
  if (widget === NODE_BODY)
    return measure.rect && bodyRect(comfyPage, id, measure.rect)
  const match = measure.widgets.find((candidate) => candidate.name === widget)
  if (!match?.visible || !match.rect) return null
  if (!(await surveyUsesVueNodes(comfyPage))) return match.rect
  const row = legacyWidgetRow(comfyPage.vueNodes.getNodeLocator(id), widget)
  return (await row.count()) ? await row.boundingBox() : match.rect
}

const changedKeys = (before: NodeState, after: NodeState) =>
  [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter((key) => before[key] !== after[key])
    .sort()

const canvasDrawnWidgets = async (comfyPage: ComfyPage, id: NodeId) =>
  comfyPage.page.evaluate(
    ({ id, hitAreaTestId, vue }) => {
      const node = window.app!.graph.getNodeById(id)
      const nodeElement = document.querySelector(
        `[data-node-id="${CSS.escape(String(id))}"]`,
      )
      const drawn: Record<string, ClientBox | null> = {}
      for (const widget of node?.widgets ?? []) {
        const custom =
          typeof widget.draw === 'function' ||
          typeof widget.mouse === 'function'
        if (!custom || Reflect.get(widget, 'element') instanceof HTMLElement)
          continue
        const hitArea = vue
          ? nodeElement?.querySelector(
              `[data-widget-name="${CSS.escape(widget.name)}"] [data-testid="${hitAreaTestId}"]`,
            )
          : null
        if (!hitArea) {
          drawn[widget.name] = null
          continue
        }
        const { x, y, width, height } = hitArea.getBoundingClientRect()
        drawn[widget.name] = { x, y, width, height }
      }
      return drawn
    },
    {
      id,
      hitAreaTestId: TestIds.widgets.legacyHitArea,
      vue: await surveyUsesVueNodes(comfyPage),
    },
  )

const selectNode = (comfyPage: ComfyPage, id: NodeId) =>
  comfyPage.page.evaluate((id) => {
    const app = window.app!
    const node = app.graph.getNodeById(id)
    if (node) app.canvas.selectNode(node)
  }, id)

export async function probeNode(
  comfyPage: ComfyPage,
  type: string,
  probe: ProbeTarget,
  popupImagePath: string,
  notes?: PlacementNotes,
): Promise<ProbeOutcome> {
  const id = await placeSurveyNode(comfyPage, type, notes)
  if (id === null) return unavailableProbe(probe, 'Node could not be placed')
  await selectNode(comfyPage, id)
  await comfyPage.nextFrame()
  const target = await targetRect(comfyPage, id, probe)
  const placed = await measureInPage(comfyPage, id)
  const viewport = comfyPage.page.viewportSize()!
  const clip = placed.rect && responseClip(placed.rect, viewport)
  if (!target || !clip)
    return unavailableProbe(probe, 'Target has no visible rectangle')
  const x = target.x + target.width * probe.x
  const y = target.y + target.height * probe.y
  if (
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    x < 0 ||
    y < 0 ||
    x >= viewport.width ||
    y >= viewport.height
  )
    return unavailableProbe(probe, 'Probe point is outside the viewport')
  const point =
    probe.target === NODE_BODY
      ? bodyClickPoint(
          placed.widgets,
          { x, y },
          await canvasDrawnWidgets(comfyPage, id),
        )
      : { x, y }
  if (!point) return unavailableProbe(probe, BODY_POINT_SKIPPED)
  await comfyPage.page.mouse.move(point.x, point.y)
  await comfyPage.nextFrame()
  const [stateBefore, popupsBefore, imageBefore] = [
    await nodeState(comfyPage, id),
    await openPopups(comfyPage),
    await comfyPage.page.screenshot({ clip }),
  ]
  await comfyPage.page.mouse.down()
  await comfyPage.page.mouse.up()
  await comfyPage.nextFrame()
  await comfyPage.nextFrame()
  const [stateAfter, popupsAfter, imageAfter] = [
    await nodeState(comfyPage, id),
    await openPopups(comfyPage),
    await comfyPage.page.screenshot({ clip }),
  ]
  const popup = popupsAfter.length > popupsBefore.length
  return {
    ...probe,
    changed: changedKeys(stateBefore, stateAfter),
    transitions: Object.fromEntries(
      changedKeys(stateBefore, stateAfter).map((key) => [
        key,
        { before: stateBefore[key] ?? null, after: stateAfter[key] ?? null },
      ]),
    ),
    popup,
    ...(popup && {
      popups: opened(popupsBefore, popupsAfter),
      popupImage: saveImage(await comfyPage.page.screenshot(), popupImagePath),
    }),
    pixels: differingPixels(
      decodePngBuffer(imageBefore),
      decodePngBuffer(imageAfter),
    ),
  }
}

async function removeSurveyNodes(comfyPage: ComfyPage) {
  await comfyPage.page.evaluate(() => {
    const graph = window.app!.graph
    const lastNodeId = graph.state.lastNodeId
    graph.clear()
    graph.state.lastNodeId = lastNodeId
  })
  await comfyPage.page.waitForFunction(
    () =>
      window.app!.graph.nodes.length === 0 &&
      !document.querySelector('[data-node-id], .dom-widget'),
    undefined,
    { timeout: SETTLE_TIMEOUT_MS },
  )
}

function collectPageErrors(page: Page, errors: string[]) {
  function collect(error: Error) {
    errors.push(error.message.split('\n')[0].slice(0, 200))
  }
  page.on('pageerror', collect)
  return () => page.off('pageerror', collect)
}

function recordingNotes() {
  const settleCapped = new Set<string>()
  const elapsedMs: ElapsedMs = { create: 0, settle: 0, measure: 0, probes: 0 }
  return {
    settleCapped,
    elapsedMs,
    onSettleCapped(urls: string[]) {
      for (const url of urls) settleCapped.add(url)
    },
  }
}

function probeImagePath(imagePath: string, index: number) {
  return imagePath.replace(/\.png$/, `.probe${index}.popup.png`)
}

async function collectSurveyType(
  comfyPage: ComfyPage,
  type: string,
  imagePath: string,
  targetsFor: (measure: NodeMeasure) => ProbeTarget[],
  classic?: NodeMeasure,
) {
  const errors: string[] = []
  const notes = recordingNotes()
  const { elapsedMs, settleCapped } = notes
  let measure: NodeMeasure = { ...NOT_RENDERED }
  let probes: ProbeOutcome[] = []
  await surveyUntilRemoved(
    errors,
    () => collectPageErrors(comfyPage.page, errors),
    async () => {
      const id = await placeSurveyNode(comfyPage, type, notes)
      if (id !== null)
        measure = await timed(elapsedMs, 'measure', () =>
          measureSurveyNode(comfyPage, id, imagePath, [], classic),
        )
      probes = await timed(elapsedMs, 'probes', () =>
        probeEachTarget(targetsFor(measure), errors, (target, index) =>
          probeNode(
            comfyPage,
            type,
            target,
            probeImagePath(imagePath, index),
            notes,
          ),
        ),
      )
    },
    () => removeSurveyNodes(comfyPage),
  )
  return {
    measure: {
      ...measure,
      errors: [...measure.errors, ...errors],
      ...(settleCapped.size > 0 && { settleCapped: [...settleCapped] }),
      elapsedMs: mapValues(elapsedMs, Math.round),
    },
    probes,
  }
}

export async function surveyRenderer(
  comfyPage: ComfyPage,
  pack: string,
  types: string[],
  renderer: SurveyRenderer,
  targetsFor: (index: number, measure: NodeMeasure) => ProbeTarget[],
  classicFor: (index: number) => NodeMeasure | undefined = () => undefined,
) {
  await comfyPage.vueNodes.setEnabled(renderer === 'nodes2')
  const timingFile = surveyTimingFile(pack)
  fs.mkdirSync(path.dirname(timingFile), { recursive: true })
  const passes: { measure: NodeMeasure; probes: ProbeOutcome[] }[] = []
  for (const [index, type] of types.entries()) {
    const pass = await collectSurveyType(
      comfyPage,
      type,
      `layout/img/${pack}/${index}.${renderer}.png`,
      (measure) => targetsFor(index, measure),
      classicFor(index),
    )
    const timing: SurveyTiming = {
      type,
      renderer,
      elapsedMs: pass.measure.elapsedMs,
    }
    fs.appendFileSync(timingFile, `${JSON.stringify(timing)}\n`)
    passes.push(pass)
  }
  return passes
}

interface SurveyTiming {
  type: string
  renderer: SurveyRenderer
  elapsedMs: ElapsedMs
}

/**
 * One line per surveyed node and renderer, appended as soon as it is surveyed,
 * so a pack that times out still leaves its timings.
 */
export function surveyTimingFile(pack: string) {
  return path.join(REPORT_DIR, 'layout', 'timing', `${pack}.jsonl`)
}

export function writeLayoutData(data: LayoutData) {
  const file = path.join(REPORT_DIR, 'layout', 'data', `${data.pack}.json`)
  writeReportFile(file, JSON.stringify(data, null, 2))
}
