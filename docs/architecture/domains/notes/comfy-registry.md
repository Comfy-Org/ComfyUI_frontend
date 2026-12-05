# Comfy Registry client notes

Constraints that code in the `comfy-registry` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Registry client

- The Comfy Registry client (`comfyRegistryService`) disables PHP-style array params in favour of repeated params.
- `inferPackFromNodeName` relies on the registry's ranking: preemption match, then `search_ranking`, then installs.
