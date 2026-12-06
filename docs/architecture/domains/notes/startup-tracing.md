# Production startup tracing notes

Constraints that code in the `startup-tracing` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Bootstrap tracer

- `extensions-load-*` phases nest inside the aggregate extension-load phase and must not be summed with it; each raises `phase_count` by one once stopped, so two when both ran. The terminal row stops open phases first and counts every started phase; the timeout row lists a still-open phase under `pending` and does not count it. Nested phases overlap their parent, so queries must never sum `phases`.
- Startup ends when the loading screen comes down (the `GraphCanvas` `finally`).
- The summary uses the tracer's own timings, not Performance API measures, because the shared measure buffer can be cleared.
