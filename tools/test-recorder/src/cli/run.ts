import { spawnSync } from 'node:child_process'
import type {
  SpawnSyncOptionsWithBufferEncoding,
  SpawnSyncReturns,
} from 'node:child_process'

type CommandOutput = Buffer | null | undefined
type RunCommandResult = Omit<
  SpawnSyncReturns<Buffer>,
  'output' | 'stdout' | 'stderr'
> & {
  output: CommandOutput[]
  stdout: CommandOutput
  stderr: CommandOutput
}

export function needsShell(platform: string = process.platform): boolean {
  return platform === 'win32'
}

export function quoteForCmd(argument: string): string {
  if (argument === '') return '""'
  if (!/[\s"&|<>^()]/.test(argument)) return argument
  return `"${argument.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')}"`
}

export function runCommand(
  command: string,
  args: string[],
  options: SpawnSyncOptionsWithBufferEncoding = {},
): RunCommandResult {
  const shell = options.shell ?? needsShell()
  const finalArgs = shell === true ? args.map(quoteForCmd) : args
  return spawnSync(command, finalArgs, {
    ...options,
    shell,
  })
}
