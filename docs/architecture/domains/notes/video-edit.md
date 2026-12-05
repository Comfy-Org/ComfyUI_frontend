# Video edit widget notes

Constraints that code in the `video-edit` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Timeline scrub

- `useTimelineScrub`: pointer capture can throw for a non-active pointer id, so scrubbing continues on bubbling events.
