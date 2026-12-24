/** Text around the story. Prototype only, so it is not translated. */
export const copy = {
  assistant: 'Claude Code',
  connected: 'Connected to ComfyUI',
  notConnected: 'Not connected to ComfyUI',
  doItForMe: 'Do it for me',
  connecting: 'Connecting to ComfyUI',
  empty: 'Ask about the workflow you have open in ComfyUI.',
  thinking: 'Thinking',
  message: 'Message Claude Code',
  send: 'Send',
  allowEdit: (workflow: string) =>
    `Allow Claude Code to edit “${workflow}” in ComfyUI?`,
  allowOnce: 'Allow once',
  alwaysAllow: 'Always allow',
  deny: 'Deny',
  loading: (scenario: string) => `Loading “${scenario}”`,
  slow: 'This is taking longer than usual',
  reload: 'Reload',
  controls: 'Prototype controls',
  settings: 'Prototype settings',
  restart: 'Restart',
  next: 'Next',
}
