import { writeFileSync } from 'node:fs'

import { errorCatalog } from '../src/locales/en/main.json'
import * as ids from '../src/platform/workflowErrors/errorCatalog/catalogIds'

const entries = new Map<string, string[]>()
function add(id: string, prefix: string) {
  const keys = entries.get(id) ?? []
  keys.push(prefix)
  entries.set(id, keys)
}

for (const id of Object.values(ids)) {
  if (
    id === ids.MISSING_CONNECTION_CATALOG_ID ||
    id === ids.UNKNOWN_VALIDATION_ERROR_CATALOG_ID
  )
    continue
  add(id, `errorCatalog.runtimeErrors.${id}`)
}
for (const key of Object.keys(errorCatalog.validationErrors)) {
  add(
    key === 'required_input_missing' ? ids.MISSING_CONNECTION_CATALOG_ID : key,
    `errorCatalog.validationErrors.${key}`,
  )
}
for (const key of Object.keys(errorCatalog.missingErrors)) {
  add(key, `errorCatalog.missingErrors.${key}`)
}

writeFileSync(
  new URL(
    '../src/platform/workflowErrors/errorCatalog/error-catalog.json',
    import.meta.url,
  ),
  JSON.stringify(
    {
      schema_version: 1,
      entries: Object.fromEntries(
        [...entries].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
      ),
    },
    null,
    2,
  ) + '\n',
)
