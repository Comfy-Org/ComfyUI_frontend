import { realpathSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

export function isMainModule(moduleUrl: string): boolean {
  const entry = process.argv.at(1)
  if (entry === undefined) return false
  if (pathToFileURL(entry).href === moduleUrl) return true
  try {
    return pathToFileURL(realpathSync(entry)).href === moduleUrl
  } catch {
    return false
  }
}
