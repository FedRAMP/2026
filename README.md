# FedRAMP Consolidated Rules for 2026

This repository builds the [FedRAMP 2026 site](https://www.fedramp.gov/2026/) with Zensical.

For a provider question, download the JSON for the certification type and class from [Latest Rules](https://www.fedramp.gov/2026/sources/rules/). The same page lists definitions and the consolidated dataset for other actors or cross-profile analysis. Use the [narrative index](https://www.fedramp.gov/2026/llms.txt) for process guidance. The [agent guide](https://www.fedramp.gov/2026/sources/#agents) explains how to read and cite the two sources together.

## Repository layout

- `content/` contains manually maintained narrative pages and assets. For branch reviews and unpublished guidance, read these files at the revision being reviewed.
- `tools/rules/fedramp-consolidated-rules.json` supplies the structured rules for the local build. The generator uses the vendored NIST OSCAL catalog in `tools/data/` for Rev5 control reference text.
- `tools/` contains the build scripts, page mappings, and templates. The build combines copied and generated Markdown in `src/` and writes the static site to `html/`. Site configuration and navigation live in `zensical.toml`.

The [2026-markdown repository](https://github.com/FedRAMP/2026-markdown) contains a flat copy of the rendered Markdown. Site and generator changes belong in this repository.

## Build locally

From a fresh clone, install the site dependencies and the exporter dependencies for the checked-out rules revision.

```sh
git clone --recurse-submodules https://github.com/FedRAMP/2026.git
cd 2026/tools
bun install --frozen-lockfile
uv venv
uv pip install -r requirements.in
bun install --cwd rules/tools --frozen-lockfile
bun run build
```

The build uses `.venv/bin/zensical` under `tools/`. Its output in `../html/` can be copied to `static/2026` in the fedramp.gov site. For a preview with live reload, run `bun run dev` from the same directory. Social card styling lives under `project.plugins.social` in `zensical.toml`.

See [verification](tools/README.md#verification) for checks on the built site and [release downloads and rules revisions](tools/README.md#release-downloads-and-rules-revisions) for how CI selects its rules source.
