#!/usr/bin/env bash
set -euo pipefail

# Resolve tools/ regardless of the caller's working directory.
cd "$(dirname "${BASH_SOURCE[0]}")/.."

echo "::group::Select project runtimes"
# The reusable workflow doesn't accept Python or Bun versions. Use the same
# tools/.tool-versions as local development on its Ubuntu x64 runner.
if [[ "${GITHUB_ACTIONS:-}" == "true" ]]; then
  mise_dir="$(mktemp -d "${RUNNER_TEMP}/cr26-mise.XXXXXX")"
  mise_version=2026.12.16
  mise_sha256=93ceecf987ea3d09a4fc609ffca05e1d9ec2e368f2e6615c85003d9cb1bdc041
  curl -fsSL --retry 3 -o "$mise_dir/mise.tar.gz" \
    "https://github.com/jdx/mise/releases/download/v${mise_version}/mise-v${mise_version}-linux-x64.tar.gz"
  printf '%s  %s\n' "$mise_sha256" "$mise_dir/mise.tar.gz" | sha256sum --check -
  tar -xzf "$mise_dir/mise.tar.gz" -C "$mise_dir" mise/bin/mise
  export PATH="$mise_dir/mise/bin:$PATH"
fi
mise install
bun_dir="$(mise where bun)"
python_dir="$(mise where python)"
export PATH="$bun_dir/bin:$python_dir/bin:$PATH"
python --version
bun --version
echo "::endgroup::"

echo "::group::Install site build dependencies"
if [[ -n "${GITHUB_PATH:-}" ]]; then
  # The production importer can pre-create tools/.venv with its own Python.
  # Rebuild it on the runner and record the project tools in archive metadata.
  python -m venv --clear .venv
  printf '%s\n' "$bun_dir/bin" "$PWD/.venv/bin" >> "$GITHUB_PATH"
else
  python -m venv .venv
fi
.venv/bin/python -m pip install --require-hashes -r requirements.txt
.venv/bin/zensical --version
bun install --frozen-lockfile
echo "::endgroup::"

echo "::group::Sync rules"
# CI deliberately builds the latest upstream main, not the recorded gitlink.
bun run sync
bun install --cwd rules/tools --frozen-lockfile
echo "::endgroup::"

echo "::group::Clear previous build output"

# Start without old HTML that could mask missing build output.
rm -rf ../html

echo "::endgroup::"

echo "::group::Build site and run tests and checks"
# The integration test in bun run check runs the full build and verifies its
# output. Keep that tested artifact for upload instead of rebuilding afterward.
bun run check
echo "::endgroup::"

echo "::group::Verify generated output"
bun run check:site
echo "::endgroup::"
