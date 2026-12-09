import { describe, expect, it } from 'vitest'

import { lazyNodeApi } from './check-lazy-node-api'

const HOST = `const l=Symbol.for('comfyui.nodeApi');`

describe('lazyNodeApi', () => {
  it('passes a runtime the host reaches only through a dynamic import', () => {
    const chunks = new Map([
      ['host.js', `${HOST}import{a}from"./shared.js";import("./runtime.js")`],
      ['shared.js', 'export const a=1'],
      ['runtime.js', `defineStore("comfyApiV4")`]
    ])

    expect(lazyNodeApi(chunks)).toEqual({ ok: true })
  })

  it.for([
    { how: 'a named import', code: `import{r}from"./runtime.js"` },
    { how: 'a bare import', code: `import"./runtime.js"` },
    { how: 'a re-export', code: `export{r}from"./runtime.js"` },
    {
      how: 'a chain of imports',
      code: `import"./middle.js"`,
      middle: `import"./runtime.js"`
    }
  ])(
    'names a runtime chunk the host reaches through $how',
    ({ code, middle }) => {
      const chunks = new Map([
        ['host.js', `${HOST}${code}`],
        ['middle.js', middle ?? ''],
        ['runtime.js', `reason:"pack_refused"`]
      ])

      expect(lazyNodeApi(chunks)).toEqual({
        ok: false,
        reason: 'eager',
        chunks: ['runtime.js']
      })
    }
  )

  it('ends its walk on chunks that import each other', () => {
    const chunks = new Map([
      ['host.js', `${HOST}import"./a.js"`],
      ['a.js', `import"./host.js";import"./runtime.js"`],
      ['runtime.js', `defineStore("comfyApiV4")`]
    ])

    expect(lazyNodeApi(chunks)).toEqual({
      ok: false,
      reason: 'eager',
      chunks: ['runtime.js']
    })
  })

  it('fails a build where no chunk installs the loader', () => {
    expect(lazyNodeApi(new Map([['app.js', '']]))).toEqual({
      ok: false,
      reason: 'no_loader'
    })
  })
})
