import { execSync } from 'node:child_process'

export interface AgentCliAdapter {
  label: string
  command: string
  buildArgs: (prompt: string) => string[]
}

export const AGENT_CLI_ADAPTERS: AgentCliAdapter[] = [
  {
    label: 'Claude Code',
    command: 'claude',
    buildArgs: (prompt) => [
      '-p',
      prompt,
      '--permission-mode',
      'acceptEdits',
      '--allowed-tools',
      'Edit,Read,Grep,Glob',
    ],
  },
  {
    label: 'Codex',
    command: 'codex',
    buildArgs: (prompt) => ['exec', '--sandbox', 'workspace-write', prompt],
  },
  {
    label: 'Gemini CLI',
    command: 'gemini',
    buildArgs: (prompt) => ['-p', prompt, '--approval-mode', 'auto_edit'],
  },
  {
    label: 'Amp',
    command: 'amp',
    buildArgs: (prompt) => ['-x', prompt],
  },
  {
    label: 'opencode',
    command: 'opencode',
    buildArgs: (prompt) => ['run', prompt],
  },
]

function realCommandExists(command: string): boolean {
  try {
    execSync(
      process.platform === 'win32'
        ? `where ${command}`
        : `command -v ${command}`,
      { stdio: 'pipe' },
    )
    return true
  } catch {
    return false
  }
}

export function detectAgentClis(
  commandExists: (command: string) => boolean = realCommandExists,
): AgentCliAdapter[] {
  return AGENT_CLI_ADAPTERS.filter((adapter) => commandExists(adapter.command))
}
