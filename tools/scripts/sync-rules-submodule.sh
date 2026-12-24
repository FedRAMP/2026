#!/usr/bin/env bash

set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
TOOLS_DIR="$(cd -- "${SCRIPT_DIR}/.." && pwd)"
REPO_ROOT="$(git -C "${TOOLS_DIR}" rev-parse --show-toplevel)"
readonly SCRIPT_DIR TOOLS_DIR REPO_ROOT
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
# Git walks up to the site repository from an empty submodule directory.
# Initialize it first and verify the worktree before changing branches.
if [[ ! -e "${RULES_WORKTREE}/.git" ]]; then
  git -C "${REPO_ROOT}" submodule update --init --depth 1 --checkout "${RULES_PATH}"
fi
if [[ "$(git -C "${RULES_WORKTREE}" rev-parse --show-toplevel)" != "${RULES_WORKTREE}" ]]; then
  printf 'Could not verify the rules submodule at %s\n' "${RULES_WORKTREE}" >&2
  exit 1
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
