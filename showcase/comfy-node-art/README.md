# COMFY noodle node art

This showcase is an editable frontend-format ComfyUI workflow and a silent
12-second capture of that workflow on the real ComfyUI canvas. The letters are
made from 68 node tiles and 63 links. No workflow was queued or executed.

## Provenance

- Frontend repository: `Comfy-Org/ComfyUI_frontend`
- Frontend base: `bfb9ed525dc7cccaec068e75277cd1d1f2989a9a`
- Frontend package version at that base: `1.63.0`
- Comfy CLI repository: `Comfy-Org/comfy-cli`
- Comfy CLI revision: `a98a519cad2c5b752fb2cda7596a88b196bed8da`
- CLI source-install version string: `0.0.0`
- CLI actor recorded in the workflow ops: `comfy-node-art-frontend`
- Browser: Playwright Chromium 153.0.8010.12, installed inside the isolated
  worktree

The task's older `ae69ba25150d2b67f46032b09e41fe9c618e72e8`
package-1.61.5 reference was inspected as context. The capture uses the actual
mandated job base above.

## Files

- `comfy-noodle-comfy.json`: editable CLI-authored workflow
- `workflow-ops.json`: all 131 explicit CLI operations
- `object_info.json`: offline mock definition for the non-executable node-art
  tile
- `author.sh` and `generate_recipe.py`: reproducible CLI authoring source
- `cli-author-receipt.json`: successful `workflow apply` receipt
- `artifact:4ebe9149-913e-4a59-8928-f018c179fa09`: privately published isolated
  browser/backend harness source, roundtrip check, deterministic camera capture,
  and MP4 encode
- `output/comfy-noodle-comfy.mp4`: generated artifact, excluded from Git
- `output/closeup.png`, `output/mid-pullback.png`, `output/hero.png`:
  representative generated frames, excluded from Git
- `output/roundtrip.json` and `output/mock-requests.json`: reload and isolation
  evidence, excluded from Git

## Reproduce

Install the exact CLI source revision into an isolated virtual environment and
run the author command. Download the private capture source artifact listed
above to `showcase/comfy-node-art/capture.ts` before running the capture command:

```bash
COMFY_CLI_BIN="$PWD/.showcase-venv/bin/comfy" \
  showcase/comfy-node-art/author.sh

PLAYWRIGHT_BROWSERS_PATH="$PWD/.showcase-browsers" \
  pnpm exec tsx showcase/comfy-node-art/capture.ts
```

`author.sh` sets `DO_NOT_TRACK=1` and calls the actual CLI command:

```bash
comfy --json workflow apply comfy-noodle-comfy.json \
  --ops workflow-ops.json \
  --input object_info.json \
  --actor comfy-node-art-frontend \
  --ack summary
```

The harness starts disposable servers only on `127.0.0.1:5178` and
`127.0.0.1:8299`, uses a fresh Playwright browser context, blocks every browser
request outside localhost, and refuses/counts any `POST /prompt`. It does not
use `browser_tests/globalSetup.ts`, `ComfyPage`, a user account, models, a GPU,
Cloud, billing, or a production queue.

## Verification

All listed commands exited 0:

```bash
python3 -m py_compile showcase/comfy-node-art/generate_recipe.py
ffprobe -v error -count_frames -show_entries \
  format=duration:stream=codec_name,codec_type,width,height,avg_frame_rate,nb_read_frames \
  -of json showcase/comfy-node-art/output/comfy-noodle-comfy.mp4
ffmpeg -v error -i showcase/comfy-node-art/output/comfy-noodle-comfy.mp4 \
  -f null -
```

Observed video properties: H.264, 1920x1080, 30 fps, 360 decoded frames,
12.000000 seconds, and no audio stream. The workflow survived two actual
frontend canvas loads with all 68 IDs, 63 links, and coordinates intact.
`mock-requests.json` records zero prompt submissions and zero browser errors;
five attempted release/feature GETs were blocked before leaving the browser.
The closeup, midpoint, and final frames were visually inspected for real node
tiles/links, readable lettering, spacing, and clipping.

Product test suites were not run because this is an isolated showcase with no
production source change. No model execution test was run by design.

## SHA-256

```text
d0c7fd8c742c8189f1e7df7f2661fd5cf6117a320e65db30a43f0baa42643ac1  comfy-noodle-comfy.json
c83d2ff4bde3f6f5b9c2d3d24a150ff14890fc82d21a01cc4de676fac2cb6efd  author.sh
5cec0aba843da510443f7b564f07f6b961eb6fbc716f2b3170163d3d122c14f2  generate_recipe.py
8096a82ca1777f438c5f49e214872c0a710b314b868210657e21d12dae363339  workflow-ops.json
befcfaab7061573d00d651ebb8fbdb41aae29f9c497e43f426591aeb69d288e0  comfy-noodle-comfy.mp4
868c9c0e2006b4c4de034de5a94027a326bc9f2bf19f8c6452851fa6ef3383be  closeup.png
e9f7abfbd7e07aafa91b57f9dffada0c52242fd5fc32ebdbd18310a60e5cf4ef  mid-pullback.png
bf384303381d0af62e9d33050bcf34eb2b8f9cc65dae663a91068e9fbd79b861  hero.png
64f5530bc0a8fc7e1d6988abe7fde8d35e687e7705966a313ae628cd9630e343  roundtrip.json
edbefa95f08d3ef7ef72133f2cfcc7d688e465811d535965734a8f729f71297d  mock-requests.json
```
