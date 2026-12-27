#!/usr/bin/env bash
set -euo pipefail

showcase_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
comfy_cli_bin="${COMFY_CLI_BIN:-comfy}"

python3 "$showcase_dir/generate_recipe.py"
DO_NOT_TRACK=1 "$comfy_cli_bin" --json workflow apply \
  "$showcase_dir/comfy-noodle-comfy.json" \
  --ops "$showcase_dir/workflow-ops.json" \
  --input "$showcase_dir/object_info.json" \
  --actor comfy-node-art-frontend \
  --ack summary
