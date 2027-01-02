import { expect, it } from 'vitest'

import { errorCatalog } from '@/locales/en/main.json'
import {
  INPUT_LEVEL_VALIDATION_ERROR_TYPES,
  NODE_LEVEL_VALIDATION_ERROR_TYPES,
} from '@/utils/executionErrorUtil'

import * as ids from './catalogIds'
import catalog from './error-catalog.json'

const validation = [
  ...INPUT_LEVEL_VALIDATION_ERROR_TYPES,
  ...NODE_LEVEL_VALIDATION_ERROR_TYPES,
].map((type) =>
  type === 'required_input_missing' ? 'missing_connection' : type,
)
const expectedIds = new Set([
  ...Object.values(ids),
  ...validation,
  'missing_node',
  'missing_model',
  'missing_media',
  'swap_nodes',
])

it('exports the resolver IDs', () => {
  expect(catalog.schema_version).toBe(1)
  expect(new Set(Object.keys(catalog.entries))).toEqual(expectedIds)
})

const sources = Object.entries(catalog.entries).flatMap(([id, prefixes]) =>
  prefixes.map((prefix) => ({
    prefix,
    key: id === 'missing_connection' ? 'required_input_missing' : id,
    fields: prefix.startsWith('errorCatalog.missingErrors.')
      ? [
          id === 'missing_model' || id === 'missing_node'
            ? 'displayMessageOss'
            : 'displayMessage',
        ]
      : ['title', 'message'],
  })),
)
it.for(Object.entries(catalog.entries))(
  'exports copy for %s',
  ([, prefixes]) => {
    expect(prefixes.length).toBeGreaterThan(0)
  },
)
it.for(sources)('$key is the ID suffix of $prefix', ({ prefix, key }) => {
  expect(prefix.endsWith('.' + key)).toBe(true)
})
it.for(
  sources.flatMap(({ prefix, fields }) =>
    fields.map((field) => prefix + '.' + field),
  ),
)('has English copy at %s', (path) => {
  expect({ errorCatalog }).toHaveProperty(path, expect.stringMatching(/\S/))
})

it('keeps both runtime and missing-resource copy for missing models', () => {
  expect(catalog.entries.missing_model).toEqual([
    'errorCatalog.runtimeErrors.missing_model',
    'errorCatalog.missingErrors.missing_model',
  ])
})

it('keeps runtime and validation copy for unloaded images', () => {
  expect(catalog.entries.image_not_loaded).toEqual([
    'errorCatalog.runtimeErrors.image_not_loaded',
    'errorCatalog.validationErrors.image_not_loaded',
  ])
})
