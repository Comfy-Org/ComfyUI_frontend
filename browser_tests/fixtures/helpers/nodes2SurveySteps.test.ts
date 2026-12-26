import type { DecodedImage } from '@e2e/fixtures/helpers/decodedImage'
import {
  bodyClickPoint,
  differingPixels,
  probeEachTarget,
  probeTargets,
  responseClip,
  surveyUntilRemoved,
  timed,
} from '@e2e/fixtures/helpers/nodes2SurveySteps'
import type {
  ClientBox,
  ElapsedMs,
  ProbeTarget,
} from '@e2e/reporters/nodes2Acceptance/layout'
import {
  surveyed,
  widget,
} from '@e2e/reporters/nodes2Acceptance/layoutTestData'
import { describe, expect, it, vi } from 'vitest'

function elapsed(): ElapsedMs {
  return { create: 0, settle: 0, measure: 0, probes: 0 }
}

function clockTicking(byMs: number) {
  let now = 0
  vi.spyOn(performance, 'now').mockImplementation(() => (now += byMs))
}

describe('timed', () => {
  it('adds the time of a phase that returns', async () => {
    clockTicking(5)
    const elapsedMs = elapsed()

    await expect(timed(elapsedMs, 'measure', async () => 'done')).resolves.toBe(
      'done',
    )

    expect(elapsedMs).toEqual({ ...elapsed(), measure: 5 })
  })

  it('adds the time of a phase that throws, and rethrows', async () => {
    clockTicking(7)
    const elapsedMs = elapsed()

    await expect(
      timed(elapsedMs, 'create', async () => {
        throw new Error('placement failed')
      }),
    ).rejects.toThrow('placement failed')

    expect(elapsedMs).toEqual({ ...elapsed(), create: 7 })
  })
})

describe('probeEachTarget', () => {
  const targets: ProbeTarget[] = [
    { target: 'first', x: 0.5, y: 0.5 },
    { target: 'second', x: 0.2, y: 0.2 },
  ]

  it('keeps a failed probe as unavailable and records its error before later page errors', async () => {
    const errors: string[] = []

    const probe = vi
      .fn<Parameters<typeof probeEachTarget>[2]>()
      .mockRejectedValueOnce(new Error('first probe crashed'))
      .mockImplementationOnce(async (target) => {
        errors.push('page error during the second probe')
        return { ...target, changed: ['widget value'], popup: false, pixels: 9 }
      })

    const probes = await probeEachTarget(targets, errors, probe)

    expect(errors).toEqual([
      'Error: first probe crashed',
      'page error during the second probe',
    ])
    expect(probes).toEqual([
      {
        ...targets[0],
        changed: [],
        popup: false,
        pixels: 0,
        unavailable: 'Error: first probe crashed',
      },
      { ...targets[1], changed: ['widget value'], popup: false, pixels: 9 },
    ])
  })

  it('gives each probe the index of its target', async () => {
    const probe = vi
      .fn<Parameters<typeof probeEachTarget>[2]>()
      .mockImplementation(async (target) => ({
        ...target,
        changed: [],
        popup: false,
        pixels: 0,
      }))

    await probeEachTarget(targets, [], probe)

    expect(probe.mock.calls).toEqual([
      [targets[0], 0],
      [targets[1], 1],
    ])
  })
})

describe('responseClip', () => {
  const viewport = { width: 200, height: 160 }
  const node: ClientBox = { x: 40, y: 50, width: 100, height: 60 }

  function page(paint: (x: number, y: number) => boolean): DecodedImage {
    const rgba = Buffer.alloc(viewport.width * viewport.height * 4, 255)
    for (let y = 0; y < viewport.height; y++)
      for (let x = 0; x < viewport.width; x++)
        if (paint(x, y))
          rgba.fill(
            0,
            (y * viewport.width + x) * 4,
            (y * viewport.width + x) * 4 + 3,
          )
    return { ...viewport, rgba }
  }

  function screenshot(image: DecodedImage, clip: ClientBox): DecodedImage {
    const rgba = Buffer.alloc(clip.width * clip.height * 4)
    for (let row = 0; row < clip.height; row++)
      image.rgba.copy(
        rgba,
        row * clip.width * 4,
        ((clip.y + row) * image.width + clip.x) * 4,
        ((clip.y + row) * image.width + clip.x + clip.width) * 4,
      )
    return { width: clip.width, height: clip.height, rgba }
  }

  function repaintedPixels(after: DecodedImage) {
    const clip = responseClip(node, viewport)!
    return differingPixels(
      screenshot(
        page(() => false),
        clip,
      ),
      screenshot(after, clip),
    )
  }

  it('stays quiet when only a bar in the band just above the node repaints', () => {
    const monitorBar = page((x, y) => y >= 38 && y < 46 && x >= 100 && x < 150)

    expect(repaintedPixels(monitorBar)).toBe(0)
  })

  it('counts a redraw inside the node', () => {
    const insideNode = page((x, y) => y >= 70 && y < 80 && x >= 60 && x < 70)

    expect(repaintedPixels(insideNode)).toBe(100)
  })

  it('keeps to the part of the node inside the viewport', () => {
    expect(
      responseClip({ x: -20, y: 140, width: 100, height: 60 }, viewport),
    ).toEqual({ x: 0, y: 140, width: 80, height: 20 })
  })
})

describe('surveyUntilRemoved', () => {
  function page() {
    const listeners = new Set<(message: string) => void>()
    return {
      raise: (message: string) => {
        for (const listener of listeners) listener(message)
      },
      collectInto: (errors: string[]) => () => {
        const collect = (message: string) => errors.push(message)
        listeners.add(collect)
        return () => listeners.delete(collect)
      },
    }
  }

  it('keeps the errors a node raises while it is removed, and none raised for the next node', async () => {
    const { raise, collectInto } = page()
    const first: string[] = []
    const second: string[] = []

    await surveyUntilRemoved(
      first,
      collectInto(first),
      async () => raise('first node measured'),
      async () => raise('first node torn down'),
    )
    await surveyUntilRemoved(
      second,
      collectInto(second),
      async () => raise('second node measured'),
      async () => {},
    )

    expect(first).toEqual(['first node measured', 'first node torn down'])
    expect(second).toEqual(['second node measured'])
  })

  it('removes the node and records the error when the survey throws', async () => {
    const errors: string[] = []
    const removeNode = vi.fn(async () => {})

    await surveyUntilRemoved(
      errors,
      () => () => {},
      async () => {
        throw new Error('placement failed')
      },
      removeNode,
    )

    expect(removeNode).toHaveBeenCalledOnce()
    expect(errors).toEqual(['Error: placement failed'])
  })

  it('keeps the survey error first when the removal that follows it also fails', async () => {
    const errors: string[] = []

    await surveyUntilRemoved(
      errors,
      () => () => {},
      async () => {
        throw new TypeError('widget.name is undefined')
      },
      async () => {
        throw new Error('removal timed out')
      },
    )

    expect(errors).toEqual([
      'TypeError: widget.name is undefined',
      'Removal after the failure: Error: removal timed out',
    ])
  })

  it('records a removal error when the survey succeeded', async () => {
    const errors: string[] = []

    await surveyUntilRemoved(
      errors,
      () => () => {},
      async () => {},
      async () => {
        throw new Error('removal timed out')
      },
    )

    expect(errors).toEqual(['Error: removal timed out'])
  })
})

describe('probeTargets', () => {
  it('clicks the center of each control in a DOM widget, and along the row of any other custom widget', () => {
    const { classic } = surveyed({
      widgets: [
        widget({
          name: 'metadata_preview',
          controls: ['button "Table"', 'button "Text"', 'button "Copy"'],
        }),
        widget({ name: 'slider' }),
      ],
    })

    expect(probeTargets(classic, 6)).toEqual([
      { target: 'metadata_preview', control: 'button "Table"', x: 0.5, y: 0.5 },
      { target: 'metadata_preview', control: 'button "Text"', x: 0.5, y: 0.5 },
      { target: 'metadata_preview', control: 'button "Copy"', x: 0.5, y: 0.5 },
      ...[0.1, 0.3, 0.5, 0.7, 0.9].map((x) => ({
        target: 'slider',
        x,
        y: 0.5,
      })),
    ])
  })
})

describe('bodyClickPoint', () => {
  const field = widget({
    name: 'field',
    rect: { x: 0, y: 30, width: 200, height: 100 },
  })
  const seed = widget({
    name: 'seed',
    rect: { x: 0, y: 140, width: 200, height: 20 },
  })
  const widgets = [field, seed]

  it('clicks bare body where it is', () => {
    expect(bodyClickPoint(widgets, { x: 50, y: 20 }, {})).toEqual({
      x: 50,
      y: 20,
    })
  })

  it('skips a point on a widget that is not drawn on the canvas', () => {
    expect(bodyClickPoint(widgets, { x: 50, y: 150 }, { field: null })).toBe(
      null,
    )
  })

  it('presses a canvas-drawn widget where the point is on classic', () => {
    expect(bodyClickPoint(widgets, { x: 50, y: 60 }, { field: null })).toEqual({
      x: 50,
      y: 60,
    })
  })

  it('aims into the hit area Nodes 2.0 gives a canvas-drawn widget', () => {
    const hitArea = { x: 10, y: 40, width: 180, height: 80 }
    expect(
      bodyClickPoint(widgets, { x: 50, y: 60 }, { field: hitArea }),
    ).toEqual({ x: 50, y: 60 })
    expect(
      bodyClickPoint(widgets, { x: 2, y: 125 }, { field: hitArea }),
    ).toEqual({ x: 10, y: 119 })
  })

  it('ignores the row of a hidden widget', () => {
    expect(
      bodyClickPoint([{ ...seed, visible: false }], { x: 50, y: 150 }, {}),
    ).toEqual({ x: 50, y: 150 })
  })
})
