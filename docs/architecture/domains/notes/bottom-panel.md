# Bottom panel notes

Constraints that code in the `bottom-panel` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Logs terminal

- The logs terminal enforces a minimum of 80 columns so output stays readable in Colab-sized containers (comfyanonymous/ComfyUI#6396).
- `useLogsTerminal` registers listeners synchronously before any await so a reconnect during mount is not missed.
- A resync aborts the mount fetch and any earlier resync so a late response cannot overwrite the post-reconnect view, and unmount mid-fetch never writes to a disposed terminal.
- After a backend restart the per-client log subscription is lost, so the resync re-subscribes.
