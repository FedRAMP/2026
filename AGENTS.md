# Repository instructions

This repository builds the Zensical site for the official FedRAMP Consolidated Rules for 2026:

<https://fedramp.gov/2026/>

Treat the machine-readable rules data as the canonical source for official 2026 rules content, and treat generated Markdown and static output as downstream renderings.

## Keep these instructions useful

- Keep `AGENTS.md` focused on durable, repository-wide rules. Do not add one-off task details or generic advice.
- Put repeatable, multi-step workflows in scripts or repo-local skills when they outgrow a short instruction here. Keep only the trigger and essential constraints in this file.
- Add guidance when a real problem repeats. Remove stale or duplicate guidance when commands, paths, or workflows change.
- Use a nested `AGENTS.md` only when a subtree needs different rules. Instructions closest to a file take precedence.
- Keep instructions provider-neutral unless a tool-specific distinction matters.

## Repository map

- `content/`: protected, manually maintained Markdown and assets. Read these files at the revision under review for branch guidance and unpublished pages.
- `tools/`: Bun scripts, tests, templates, shared configuration, and the `rules` submodule.
- `tools/data/NIST_SP-800-53_rev5_catalog.xml`: vendored NIST source for control titles, statements, family names, and assignment parameters. Use it locally in builds and tests. Update the catalog and its [provenance](tools/data/README.md#nist-sp-800-53-revision-5-oscal-catalog) together.
- `tools/config.json`: shared paths and mappings for generated rulesets, provider class indexes, definitions, deadlines, indicators, and control references.
- `tools/rules/fedramp-consolidated-rules.json`: canonical rules data.
- `src/`: generated Zensical input. Builds clear and recreate it.
- `html/`: generated static site output.
- `zensical.toml`: site configuration and navigation.

## Content and generated files

- Do not modify `content/` without explicit user permission. If a task appears to require a manual content edit, stop and ask.
- Scripts must not write to `content/`. Generated Markdown belongs in `src/`.
- Do not hand-edit `src/` or `html/`. Change the relevant source, configuration, template, or script and rebuild.
- Generated mappings must not shadow files copied from `content/`; the generator should fail on a collision.
- Preserve unrelated user changes in a dirty worktree.

## Commands and verification

Run project tooling from `tools/`. For setup, use the [local build instructions](README.md#build-locally). After a change that affects output, build the site, inspect the resulting `src/` pages, and run the [repository checks](tools/README.md#verification). Report any checks you could not run. Treat TypeScript diagnostics in `tools/scripts/**/*.ts` as failures and keep the Bun types in `tools/tsconfig.json`.

A local build uses the checked-out `tools/rules` revision. Preserve CI’s explicit sync to upstream `FedRAMP/rules` `main`. The same site commit can build with different rules revisions. See [release downloads and rules revisions](tools/README.md#release-downloads-and-rules-revisions).

## Generation rules

Prefer configuration and templates over hardcoded output paths or filters:

- `tools/config.json`
- `tools/scripts/build-markdown.ts`
- `tools/templates/template.hbs`
- `tools/templates/reference-index.hbs` for provider class ruleset indexes
- `tools/templates/partials/`

Generated definitions must remain one alphabetical list of `##` term headings. Definitions with a `tag` also appear in the **Important Related Terms** table, and each definition links back to its table row. Keep this behavior aligned across the generator, main template, and `tools/templates/partials/definition.hbs`.

## Required workflow

When the user asks for a changelog, branch changelog, public change summary, or summary of all changes on the current branch, use `$public-branch-changelog` from `.agents/skills/public-branch-changelog/SKILL.md`.

This workflow is mandatory for those requests. Agents without skill support should read that file and follow it directly.

## Source-derived tests

Tests comparing generated output with rules or manual content must read the current local source files and derive expected content from them. Do not freeze production wording, identifiers, counts, dates, or destinations in assertions. Keep source expectations independent of generator view models; use small synthetic fixtures with explicit expected results for behavior and edge cases. NIST expectations come from the vendored OSCAL catalog, not copied control facts.
