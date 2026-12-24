#!/usr/bin/env bash
# Keep the Linux Python environment, build artifacts and profiles off the Windows mount.
set -euo pipefail
export PATH="$HOME/.local/bin:$HOME/.cargo/bin:$PATH"
export CARGO_TARGET_DIR="${XDG_CACHE_HOME:-$HOME/.cache}/autra-c-coverage/target"
# Each Rust test can launch a parallel native build. Keep CPU time for
# the protocol timing probes even on hosts with many logical cores.
export RUST_TEST_THREADS="${RUST_TEST_THREADS:-2}"
repo=$PWD
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
git ls-files --cached --others --exclude-standard -z |
    rsync -a --safe-links --ignore-missing-args --from0 --files-from=- ./ "$work/"
cd "$work"
uv run --locked --group coverage python -m autosar_tooling.c_coverage
diff -qr runtime "$repo/runtime"
rsync -a build/coverage/c/ "$repo/build/c-coverage-full/report/"
cat build/coverage/c/coverage-summary.json
