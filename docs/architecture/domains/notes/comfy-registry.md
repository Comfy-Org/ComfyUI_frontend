# Comfy Registry client notes

Constraints that code in the `comfy-registry` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Registry client

- The Comfy Registry client (`comfyRegistryService`) disables PHP-style array params in favour of repeated params.
- `inferPackFromNodeName` relies on the registry's ranking: preemption match, then `search_ranking`, then installs.

## Pack search

- `AlgoliaNodePack` mirrors the record comfy-api writes to the Algolia index (`mapper/algolia.go` in Comfy-Org/comfy-api); change the two together.
- A pack search's `hasMore` is omitted when Algolia reports no page count, so undefined means unknown, not false.
- A pack search's `rawResultsEmpty` describes the raw query only: it can be true while the result still carries fallback hits.
