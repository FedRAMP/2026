#!/usr/bin/env bash

set -euo pipefail

readonly SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
readonly TOOLS_DIR="$(cd -- "${SCRIPT_DIR}/.." && pwd)"
readonly REPO_ROOT="$(git -C "${TOOLS_DIR}" rev-parse --show-toplevel)"
readonly RULES_PATH="tools/rules"
readonly RULES_WORKTREE="${REPO_ROOT}/${RULES_PATH}"
readonly RULES_MODULE="tools/rules"

if (( $# > 1 )); then
  printf 'Usage: bun run sync [rules-branch]\n' >&2
  exit 2
fi

readonly RULES_BRANCH="${1:-main}"

if ! git check-ref-format --branch "${RULES_BRANCH}" >/dev/null; then
  printf 'Invalid rules branch name: %s\n' "${RULES_BRANCH}" >&2
  exit 2
fi

git -C "${REPO_ROOT}" submodule sync --recursive "${RULES_PATH}"
git -C "${REPO_ROOT}" config --remove-section "submodule.fedramp-rules" 2>/dev/null || true
git -C "${REPO_ROOT}" config "submodule.${RULES_MODULE}.branch" "${RULES_BRANCH}"
if ! git -C "${RULES_WORKTREE}" rev-parse --git-dir >/dev/null 2>&1; then
  git -C "${REPO_ROOT}" submodule update --init --depth 1 --checkout "${RULES_PATH}"
fi
git -C "${RULES_WORKTREE}" remote set-branches origin "${RULES_BRANCH}"
git -C "${RULES_WORKTREE}" fetch --depth 1 origin \
  "+refs/heads/${RULES_BRANCH}:refs/remotes/origin/${RULES_BRANCH}"
git -C "${RULES_WORKTREE}" checkout -B "${RULES_BRANCH}" "origin/${RULES_BRANCH}"

# Keep the submodule working tree focused on the upstream artifacts this repo consumes.
git -C "${RULES_WORKTREE}" sparse-checkout init --no-cone
git -C "${RULES_WORKTREE}" sparse-checkout set --no-cone \
  /CHANGELOG.yml \
  /fedramp-consolidated-rules.json \
  /schemas/fedramp-consolidated-rules.schema.json \
  /tools/export-profile.ts \
  /tools/src/ \
  /tools/fedramp-rules.config.json \
  /tools/.gitignore \
  /tools/package.json \
  /tools/bun.lock
