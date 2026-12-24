# FedRAMP Consolidated Rules for 2026

This repository builds the [FedRAMP 2026 site](https://www.fedramp.gov/2026/) with Zensical.

Use the [download manifest](https://www.fedramp.gov/2026/sources/latest/manifest.json) or [Latest Rules Markdown index](https://www.fedramp.gov/2026/sources/rules/index.md) to select a provider profile by certification type and class. The same release includes definitions and the consolidated dataset for other actors or cross-profile analysis. Use the [narrative index](https://www.fedramp.gov/2026/llms.txt) for process guidance. The [agent guide](https://www.fedramp.gov/2026/sources/index.md#agents) explains how to read and cite the two sources together.

## Repository layout

- `content/` contains manually maintained narrative pages and assets. For branch reviews and unpublished guidance, read these files at the revision being reviewed.
- `tools/rules/fedramp-consolidated-rules.json` supplies the structured rules for the local build. The generator uses the vendored NIST OSCAL catalog in `tools/data/` for Rev5 control reference text.
- `tools/` contains the build scripts, page mappings, and templates. The build combines copied and generated Markdown in `src/` and writes the static site to `html/`. Site configuration and navigation live in `zensical.toml`.

The site publishes Markdown for the narrative pages and Latest Rules. The [full narrative text](https://www.fedramp.gov/2026/llms-full.txt) includes only manually maintained guidance. Generated references are HTML views of the JSON data.

## Build locally

Use [mise](https://mise.jdx.dev/getting-started.html) to install the Python and Bun versions in [tools/.tool-versions](tools/.tool-versions). GitHub Actions verifies that the [shared builder](https://github.com/FedRAMP/shared-workflows/blob/v1/.github/workflows/build-zensical-artifact.yml) supplies the same Python, Bun, and Zensical versions. Both builds use the [hashed dependencies](tools/requirements.txt).

```sh
git clone --recurse-submodules https://github.com/FedRAMP/2026.git
cd 2026/tools
mise install
export PATH="$(mise where bun)/bin:$(mise where python)/bin:$PATH"
python -m venv .venv
.venv/bin/python -m pip install --require-hashes -r requirements.txt
bun install --frozen-lockfile
bun install --cwd rules/tools --frozen-lockfile
bun run build
```

If you already have the pinned runtimes on your path, skip the mise steps. After a Python upgrade, move the previous `tools/.venv` aside before recreating it. The build uses `.venv/bin/zensical` under `tools/`. Its output in `../html/` can be copied to `static/2026` in the fedramp.gov site. For a preview with live reload, run `bun run dev` from the same directory. Social card styling lives under `project.plugins.social` in `zensical.toml`.

See [verification](tools/README.md#verification) for checks on the built site and [release downloads and rules revisions](tools/README.md#release-downloads-and-rules-revisions) for how CI selects its rules source.
