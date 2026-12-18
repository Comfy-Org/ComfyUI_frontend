#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
here="$repo_root/scripts/nodes2-acceptance"
: "${COMFYUI_DIR:?Set COMFYUI_DIR to a ComfyUI checkout}"
python="${COMFYUI_PYTHON:-$COMFYUI_DIR/.venv/bin/python}"
work="${NODES2_ACCEPTANCE_WORK_DIR:-$repo_root/temp/nodes2-acceptance}"
export COMFYUI_OVERLAY="$work/comfyui-overlay"
projects="${NODES2_ACCEPTANCE_PROJECTS:-inputs packs layout perf}"
inputs_port="${NODES2_ACCEPTANCE_INPUTS_PORT:-18461}"
packs_port="${NODES2_ACCEPTANCE_PACKS_PORT:-18462}"
perf_port="${NODES2_ACCEPTANCE_PERF_PORT:-18463}"
layout_shards="${NODES2_ACCEPTANCE_LAYOUT_SHARDS:-3}"
test_build="${NODES2_ACCEPTANCE_TEST_BUILD:-}"
prod_build="${NODES2_ACCEPTANCE_PROD_BUILD:-}"
compat_pack="${NODES2_ACCEPTANCE_COMPAT_PACK:-}"
upstream_patches="${NODES2_ACCEPTANCE_UPSTREAM_PATCHES:-}"
read -r -a staged_patches <<<"${NODES2_ACCEPTANCE_STAGED_PATCHES:-}"
if [[ -n $compat_pack && -n $upstream_patches ]]; then
  echo 'Set NODES2_ACCEPTANCE_COMPAT_PACK (Run A) or NODES2_ACCEPTANCE_UPSTREAM_PATCHES (Run B), not both' >&2
  exit 2
fi
if [[ ${#staged_patches[@]} -gt 0 && -z $upstream_patches ]]; then
  echo 'NODES2_ACCEPTANCE_STAGED_PATCHES needs NODES2_ACCEPTANCE_UPSTREAM_PATCHES' >&2
  exit 2
fi
packs_backend="$work/packs"
patch_args=()
if [[ -n $upstream_patches ]]; then
  packs_backend="$work/packs-patched"
  patch_args=(--patched "$packs_backend" --patches "$upstream_patches")
  for staged in ${staged_patches[@]+"${staged_patches[@]}"}; do
    patch_args+=(--staged-patch "$staged")
  done
fi
startup_attempts="${NODES2_ACCEPTANCE_STARTUP_ATTEMPTS:-90}"
[[ $startup_attempts =~ ^[1-9][0-9]*$ ]] || {
  echo "NODES2_ACCEPTANCE_STARTUP_ATTEMPTS must be a whole number above 0, not '$startup_attempts'" >&2
  exit 2
}
if [[ ${#staged_patches[@]} -gt 0 ]]; then
  (cd "$repo_root" && pnpm exec tsx "$here/setupPacks.ts" --check "${patch_args[@]}")
fi
grep_args=()
[[ -n ${NODES2_ACCEPTANCE_GREP:-} ]] && grep_args=(--grep "$NODES2_ACCEPTANCE_GREP")

export NODES2_ACCEPTANCE_RUN="${NODES2_ACCEPTANCE_RUN:-$(date +%Y-%m-%d_%H%M%S)-$("$python" -c 'import uuid; print(uuid.uuid4())')}"
export NODES2_ACCEPTANCE_BUILD="${NODES2_ACCEPTANCE_BUILD:-$(git -C "$repo_root" rev-parse --short=10 HEAD)}"
if [[ -n ${NODES2_ACCEPTANCE_VARIANT:-} ]]; then
  export NODES2_ACCEPTANCE_REPORT_DIR="${NODES2_ACCEPTANCE_REPORT_DIR:-nodes2-acceptance-report/$NODES2_ACCEPTANCE_RUN/$NODES2_ACCEPTANCE_VARIANT}"
fi
report_dir="${NODES2_ACCEPTANCE_REPORT_DIR:-nodes2-acceptance-report/$NODES2_ACCEPTANCE_RUN}"
[[ $report_dir = /* ]] || report_dir="$repo_root/$report_dir"
logs="$report_dir/logs"
mkdir -p "$logs" "$work"

wants() { [[ " $projects " == *" $1 "* ]]; }

servers=()
startup_pid=""
startup_backend=""
stop_servers() {
  if [[ -n $startup_pid ]]; then
    kill "$startup_pid" 2>/dev/null || true
    if wait "$startup_pid" 2>/dev/null; then
      servers+=("$(cat "$startup_backend/server.pid")")
    fi
  fi
  for pid in ${servers[@]+"${servers[@]}"}; do
    kill "$pid" 2>/dev/null || true
  done
  servers=()
}
trap stop_servers EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

serve() {
  local port=$1 backend=$2 frontend=$3
  shift 3
  startup_backend="$backend"
  "$here/serve.sh" "$port" "$backend" "$frontend" "$@" &
  startup_pid=$!
  wait "$startup_pid"
  servers+=("$(cat "$backend/server.pid")")
  startup_pid=""
}

stop_server() {
  local backend=$1 pid kept_pid kept=()
  pid="$(cat "$backend/server.pid")"
  kill "$pid" 2>/dev/null || true
  while kill -0 "$pid" 2>/dev/null; do sleep 0.2; done
  for kept_pid in ${servers[@]+"${servers[@]}"}; do
    [[ $kept_pid == "$pid" ]] || kept+=("$kept_pid")
  done
  servers=(${kept[@]+"${kept[@]}"})
}

run_project() {
  local project=$1 port=$2 backend=$3
  shift 3
  local log_name="${LOG_NAME:-$project}"
  echo "$(date +%T) $log_name started"
  local status=0
  (
    cd "$repo_root"
    PLAYWRIGHT_TEST_URL="http://127.0.0.1:$port" \
      PLAYWRIGHT_SETUP_API_URL="http://127.0.0.1:$port" \
      TEST_COMFYUI_DIR="$backend" \
      pnpm exec playwright test --project="$project" --retries=0 --workers=1 \
      --reporter=line,./browser_tests/reporters/nodes2AcceptanceReporter.ts \
      --output="test-results/$NODES2_ACCEPTANCE_RUN/$log_name" ${grep_args[@]+"${grep_args[@]}"} "$@"
  ) >"$logs/$log_name.log" 2>&1 || status=$?
  echo "$(date +%T) $log_name finished (exit $status): $(grep -E '^ +[0-9]+ (passed|failed|flaky|skipped)' "$logs/$log_name.log" | tr -s ' ' | tr '\n' ' ')"
  return "$status"
}

shard_backend() {
  local shard=$1
  if [[ $shard == 1 ]]; then
    echo "$packs_backend"
    return
  fi
  local backend="$work/packs-shard-$shard"
  mkdir -p "$backend/custom_nodes"
  for pack in "${packs[@]}"; do
    ln -sfn "$packs_backend/custom_nodes/$pack" "$backend/custom_nodes/$pack"
  done
  ln -sfn "$packs_backend/python-overlay" "$backend/python-overlay"
  cp "$packs_backend/packs.txt" "$backend/packs.txt"
  echo "$backend"
}

run_layout_shards() {
  local shard shard_pids=()
  for shard in $(seq 1 "$layout_shards"); do
    local port=$((packs_port + (shard - 1) * 10))
    local backend
    backend="$(shard_backend "$shard")"
    serve "$port" "$backend" "$prod_build" "${packs[@]}"
    LOG_NAME="nodes2-acceptance-layout-$shard" run_project nodes2-acceptance-layout "$port" "$backend" --shard="$shard/$layout_shards" &
    shard_pids+=("$!")
  done
  local pid
  for pid in "${shard_pids[@]}"; do wait "$pid" || status=$?; done
  (cd "$repo_root" && pnpm exec playwright test --project=nodes2-acceptance-layout \
    --grep 'no test has this title' --pass-with-no-tests \
    --output="test-results/$NODES2_ACCEPTANCE_RUN/layout-report" \
    --reporter=./browser_tests/reporters/nodes2AcceptanceReporter.ts >/dev/null 2>&1) || true
}

cd "$repo_root"
if wants inputs && [[ -z $test_build ]]; then
  echo "Building the test bundle"
  pnpm build:test >"$logs/build-test.log" 2>&1
  test_build="$repo_root/dist/test"
fi
if { wants packs || wants layout || wants perf; } && [[ -z $prod_build ]]; then
  echo "Building the production bundle"
  NODE_ENV=production pnpm exec vite build --config vite.config.mts \
    --outDir "$work/dist-prod" --emptyOutDir >"$logs/build-prod.log" 2>&1
  prod_build="$work/dist-prod"
fi
echo "Installing the pinned packs and ComfyUI's newer requirements"
pnpm exec tsx "$here/setupPacks.ts" --backend "$work/packs" --python "$python" --comfyui "$COMFYUI_DIR" \
  ${patch_args[@]+"${patch_args[@]}"}

status=0
inputs_pid=""
if wants inputs; then
  serve "$inputs_port" "$work/inputs" "$test_build"
  run_project nodes2-acceptance "$inputs_port" "$work/inputs" &
  inputs_pid=$!
fi
if wants packs || wants layout; then
  read -r -a packs <"$packs_backend/packs.txt" || true
  if [[ -n $compat_pack ]]; then
    ln -sfn "$(cd "$compat_pack" && pwd)" "$packs_backend/custom_nodes/ComfyCompatibilityNodes"
    packs+=(ComfyCompatibilityNodes)
  fi
  if wants packs; then
    serve "$packs_port" "$packs_backend" "$prod_build" "${packs[@]}"
    run_project nodes2-acceptance-packs "$packs_port" "$packs_backend" || status=$?
    stop_server "$packs_backend"
  fi
  if wants layout; then run_layout_shards; fi
fi
if [[ -n $inputs_pid ]]; then wait "$inputs_pid" || status=$?; fi

if wants perf; then
  stop_servers
  serve "$perf_port" "$work/perf" "$prod_build"
  run_project nodes2-acceptance-perf "$perf_port" "$work/perf" --grep-invert @slow || status=$?
fi

echo "Reports: $report_dir"
echo "All runs: $repo_root/nodes2-acceptance-report/index.html"
exit "$status"
