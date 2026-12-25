# cr26-site Tools

The `tools/` package prepares the Zensical site input and generates Markdown from the FedRAMP consolidated rules data.

The primary rules source is:

```text
tools/rules/fedramp-consolidated-rules.json
```

Generated pages are configured in `tools/config.json` and rendered through Handlebars templates in `tools/templates/`.

## Current Pipeline

Run all project tooling from `tools/`. The repository root does not have a `package.json`.

Follow the [local setup](../README.md#build-locally) to select Python and Bun from `.tool-versions` and install Zensical from the hashed `requirements.txt`. Run `bun run scripts/config.ts` to print and verify the three installed versions against `.tool-versions` and `requirements.in`. Build and preview run the same check.

In GitHub Actions, the [shared builder](https://github.com/FedRAMP/shared-workflows/blob/v1/.github/workflows/build-zensical-artifact.yml) installs Bun and creates `tools/.venv` from its Python pin and hashed Linux requirements. Both preview and production verify the three versions before syncing rules. They apply `tools/requirements.txt` in that same environment so the Markdown dependencies match local builds. Coordinate version changes with the shared builder so these pins stay aligned.

When updating Bun, keep `packageManager` and `@types/bun` in `package.json` aligned with `.tool-versions`. Refresh both lockfiles with `bun install` and `npm install --package-lock-only --ignore-scripts`. When updating Python or Zensical, regenerate the dependency hashes from `tools/` with the selected Python on your path.

```sh
uv pip compile requirements.in --python-version "$(python -c 'import platform; print(platform.python_version())')" --universal --generate-hashes --output-file requirements.txt
```

1. Read shared paths and mappings from `config.json` and copy manual content into a fresh `../src/`.
2. Generate the [release downloads](#release-downloads-and-rules-revisions), [narrative corpus and Markdown export settings](#llm-exports).
3. Generate the configured Markdown pages. Provider class references use the exported profiles. Rev5 references use the local OSCAL catalog in `data/NIST_SP-800-53_rev5_catalog.xml` for NIST control text.
4. Run Zensical with the configuration derived from `../zensical.toml` and write the static site to `../html/`.

`content/` is manual source content. Scripts should not write to it. Generated Markdown belongs in `src/`, and generated mappings must not shadow copied `content/` files.

## Release downloads and rules revisions

GitHub Pages serves the preview. Its workflow sets `preview-urls: true`, so the shared builder changes `project.site_url` to `https://preview.fedramp.gov/2026/`. The production importer sets `preview-urls: false` and keeps `https://www.fedramp.gov/2026/`. Local builds use the checked-in URL. The HTML theme and Markdown exports use `project.extra.published_url` to recognize links to this site and point them and the download examples at the selected host. The rules JSON stays unchanged.

A local build uses the dataset, exporter, and changelog in the selected `rules/` checkout. From `tools/`, run `git -C rules rev-parse HEAD` to identify that revision. CI’s `scripts/build-ci.sh` calls `bun run sync` to fetch upstream `FedRAMP/rules` `main` before building. For a branch review, keep the selected revision. To identify a website release, inspect metadata from the deployed download when available.

`scripts/build-sources.ts` joins `info.meta.baseline` and the two-digit `info.version` with `.v`. For example, `"CR26"` and `"33"` produce `CR26.v33`. The Latest Rules page and navigation display that name, and the generator selects the entry with that `version` in `rules/CHANGELOG.yml`. The JSON retains the separate fields.

The build writes formatted and minified copies of the consolidated rules, definitions, and provider profiles (20x A–C and Rev5 B–D). The Sources page at `../src/sources/rules.md` links to stable filenames in `latest/`. For example, the same minified consolidated file is also written to `../src/sources/CR26.v33/fedramp-consolidated-rules-CR26.v33-min.json`. Provider class indexes use the same download rows as Sources.

Latest Rules links to `sources/latest/manifest.json` alongside the downloads. The `sources/latest/` directory contains only JSON files. The manifest identifies the release, baseline, version, and last update. Its `schema_url` points to the consolidated rules schema copied from the same checkout into the release directory. Each of `consolidated`, `definitions`, and the entries in `profiles` (such as `20x-a`) has a `formatted` and a `minified` record with an absolute URL, byte count, approximate token count using `o200k_base`, and SHA-256 checksum of the published bytes.

Run `bun run scripts/build-sources.ts` to regenerate the release page, JSON downloads, and navigation label. After selecting a different rules checkout, install its exporter dependencies with `bun install --cwd rules/tools --frozen-lockfile`.

## Commands

```bash
bun run dev
```

Starts the local development pipeline and Zensical development server. It copies `../content` into `../src`, generates configured Markdown, then starts `zensical serve` with the same generated configuration as the build.

The dev script watches manual content, templates, config, generator code, the consolidated rules JSON, and the rules changelog. Watch rebuilds are debounced by `dev.watchDebounceMs` in `config.json`; the current default is 1000 milliseconds.

Navigation edits in `zensical.toml` refresh the runtime configuration. The wrapper only regenerates rule pages when the set of searchable pages changes. It watches the config directory so editor atomic saves remain detectable. Generated files are compared before writing and replaced atomically. Only obsolete generated files are deleted after successful rendering. A template or navigation error leaves existing generated pages in place.

When a rebuild needs to replace the entire `src/` directory, the dev script stops the preview first and restarts it on the same address after generation succeeds. Ordinary file edits use live reload.

If the preview process exits, the dev watcher stays running and retries after the next successful source or config change. Fix the error and save again; there is no need to restart the whole command. To run a separate preview, pass Zensical serve options, for example `bun run dev --dev-addr 127.0.0.1:8001`.

```bash
bun run build
```

Runs the full static build and writes `../html`.
The build wrapper removes Zensical's generated cache before invoking Zensical
so large generated references receive a clean build without relying on
Zensical's parallel `--clean` cache deletion.

```bash
bun run sync
```

Syncs the `rules` submodule from the `main` branch of `https://github.com/FedRAMP/rules.git`.
Pass a branch name to sync the submodule from that branch instead:

```bash
bun run sync pwx-523
```

```bash
bun run fix
```

Runs the header fixer script, currently `scripts/fix-headers.ts`.

## Verification

Run `bun run check` for the test suite, TypeScript checks, and non-failing content style warnings. The integration test builds the site and checks its rendered output against the source. Run `bun run check:site` after a build to verify the homepage and generated pages against the manifest. For individual checks, use `bun run test` (which sets a 60-second per-test timeout; pass `--timeout 60000` when calling `bun test` directly) or `bunx tsc -p tsconfig.json --noEmit`.

## Git Hooks

This repo includes a tracked pre-commit hook in `../.githooks/pre-commit` that runs `bun run check` from `tools/`.

Enable it in a clone with:

```bash
git config core.hooksPath .githooks
```

## Configuration

All shared paths and generated Markdown mappings live in `tools/config.json`.

Important path settings:

- `paths.src`: generated Zensical input directory, currently `../src`.
- `paths.content`: manually edited source content, currently `../content`.
- `paths.html`: generated static output, currently `../html`.
- `paths.rulesFile`: consolidated rules JSON.
- `paths.oscalCatalogFile`: local NIST SP 800-53 Revision 5 OSCAL XML catalog.
- `paths.template`: default Handlebars page template.
- `paths.partials`: shared Handlebars partials.
- `paths.zensicalConfig`: site configuration used by dev and build.

Generated files are tracked in the manifest named by `generated.manifest`, currently `.generated-markdown.json` inside `src/`. The generator removes obsolete files from the previous manifest after rendering, and it refuses to generate a file that would shadow a manual `content/` file.

## Page Pictographs

Manual Markdown pages can declare one source in frontmatter. During build, the copy step reads this `picto` frontmatter and inserts the rendered pictograph span below the frontmatter before the first heading.

Manual source pages usually use:

```markdown
---
picto:
  source: person
---
```

Generated or machine-sourced pages use:

```markdown
---
picto:
  source: machine
---
```

Source values:

```text
person
machine
```

Tooltips and rendered icon definitions are configured in `pictographs` in `config.json`.
Generated pages always render the machine source pictograph. Status values from the rules JSON remain content metadata and do not render a page pictograph.

## Generated Page Introductions

Every generated page mapping accepts an optional `introduction` string containing
Markdown. It appears immediately below the title, before existing purpose text or
other page content. For example, the `provider-important-deadlines` mapping can use:

```json
"introduction": "hello this is a test\n- a list\n- more lists\n- even more to a list"
```

Use `\n` for line breaks and `\n\n` for paragraph breaks. Omitted, empty, or
whitespace-only introductions render nothing. When a mapping generates multiple
pages, its introduction appears on each page, including companion and family pages.
Custom templates receive `introduction` in their context and can render it with
`{{> introduction}}`.

## Generated Trigram Lookup

`generated.trigramDocuments` configures the `trigrams.md` lookup page. Each mapping
sets `id`, `title`, `description`, `output`, and an optional `template` (default:
`templates/trigrams.hbs`). Edit that template to change the introduction or other
surrounding text. The plain Markdown table uses the site's existing Tablesort script.

`definitionDocumentMappingId`, `ruleDocumentMappingId`, and `ksiDocumentMappingId`
select the complete definitions, per-ruleset, and single-page KSI reference mappings.
The `collections` array supplies `trigram`, `name`, and `mappingId` for collection
entries without source metadata (FRR, KSI, and CTL). Links resolve from generated
artifacts, so changing a destination mapping's output also updates the lookup.

Rows come from FRD metadata, every FRR ruleset and its `info.subsets`, and every KSI
theme. KSI themes appear without the `KSI-` prefix (for example, `CED`).
Subset trigrams appear once without a ruleset prefix (for example, `CSO`).
When multiple rulesets share a subset trigram, its name comes from the first
ruleset alphabetically by trigram and it appears as plain text without a link.
Subsets used by only one ruleset retain their section links. Individual definitions, rules,
indicators, and controls are excluded. Rows
sort alphabetically by trigram. Missing or ambiguous target pages, missing section
anchors, and duplicate trigrams fail generation instead of producing broken links.
The page uses the same generated manifest and manual-content collision protection
as other generated pages.

## Generated Definitions

Add an entry to `generated.definitionDocuments` in `config.json`:

```json
{
  "id": "fedramp-definitions",
  "title": "FedRAMP Definitions",
  "output": "definitions.md",
  "includeEffectiveDates": false,
  "source": {
    "collection": "FRD",
    "types": ["20x", "rev5"],
    "includeAll": true,
    "allPosition": "first"
  }
}
```

Definition mapping fields:

- `id`: stable identifier for the mapping.
- `title`: page H1. If omitted, the FRD document title is used.
- `output`: destination path relative to `paths.src`; the default site location is `definitions.md`.
- `template`: optional Handlebars template path relative to `tools/`; defaults to `paths.template`.
- `emptyBehavior`: `write` keeps an empty page, `skip` omits it when no definitions match.
- `includeEffectiveDates`: set to `false` to omit the top applicability block.
- `source.collection`: must be `FRD`.
- `source.types`: one or more certification types, such as `["20x"]` or `["rev5"]`.
- `source.includeAll`: include `data.all` definitions with each selected type.
- `source.allPosition`: place `data.all` definitions `first` or `last`.

Generated definition pages render the FRD purpose first, then an **Important Related Terms** table for definitions with a `tag` value. Each table row has a stable anchor, and each definition that belongs to a group links back to that table row. Definitions themselves render as a single alphabetical list of `##` headings, regardless of whether they have a `tag`.

## Generated Subset Applicability

Mappings with `source.providerProfile` render the rules CLI export for that certification type and the single selected class. The site build passes the same parsed documents to Sources and Markdown. Standalone Markdown generation invokes the CLI in the configured rules checkout. Provider ruleset pages and indexes take FRR membership from the export, KSI pages group its indicators by force, and Rev5 pages join its CTL entries to the vendored OSCAL catalog.

For broader mappings, generated FRR subset sections show the effective applicability of their included rules. Frameworks, paths, and actors come from subset metadata. Class membership comes from the subset unless `varies_by_class.<class>.applicable` explicitly sets it to `true` or `false`. A missing class variant inherits subset membership, and `MAY` is still applicable. The flag changes only class membership. Rule pages, reference counts, summaries, and link targets use the same selection logic; empty subsets are omitted. Class A uses this shared pipeline without a companion page.

Certification types, classes, and audiences in the labels are narrowed to the current mapping. Empty subset class lists retain class-independent behavior when no membership flags are supplied. Certification paths are displayed but are not mapping filters.

## FRR and KSI class content

Resolve each class independently before rendering: start with top-level content, then replace each field supplied by that class's variant. Missing variants inherit all top-level content. Arrays and objects replace the entire field, without concatenation or recursive merging. Fields absent at both levels remain absent.

The supported fields are `statement`, `following_information`, `following_information_bullets`, `force`, `notes`, `schema`, `note`, `artifacts`, `timeframe_type`, `timeframe_num`, `timeframe_num_min`, `timeframe_num_max`, `rev5_controls_list`, `pain_timeframes`, and `effective_date`. The resolver is in `scripts/class-content.ts`; a test checks its fields against the local schema.

FRR entries label their applicable classes separately from force. Single-class pages render resolved content directly. Shared pages render common effective content once, with class-specific forces when needed; differing effective content appears in class tabs. Each tab includes inherited fields. FRD does not use class resolution. CTL guidance and parameters retain their separate common/class rendering contract.

Provider certification landing pages in `content/providers/20x/index.md` and `content/providers/rev5/index.md` link to the Provider-filtered class references. Class-specific rulesets, KSI pages, and Rev5 control references are generated beneath those paths in class subdirectories. The framework landing pages remain manual; only the class indexes are generated. The Ruleset Reference retains complete rulesets and the full control reference. All-class deadline pages link to the complete rulesets when no audience-specific all-class destination exists.

## Generated KSI Pages

Add an entry to `generated.ksiDocuments` in `config.json`:

```json
{
  "id": "ksi-themes",
  "output": "reference/ksi-themes/{KSI}.md",
  "outputMode": "themes",
  "definitionsHref": "../../../definitions/",
  "source": {
    "collection": "KSI",
    "themes": "ALL"
  }
}
```

Use `outputMode: "single"` when selected KSI themes should be grouped into one generated page:

```json
{
  "id": "complete-ksi-reference",
  "title": "Key Security Indicators",
  "output": "reference/key-security-indicators.md",
  "outputMode": "single",
  "definitionsHref": "../definitions/",
  "source": {
    "collection": "KSI",
    "themes": "ALL"
  }
}
```

KSI mapping fields:

- `id`: stable identifier for the mapping.
- `title`: page H1. If omitted, theme pages use the KSI theme name and single pages use `Key Security Indicators`.
- `output`: destination path relative to `paths.src`. Use `{KSI}` or `{theme}` as the lowercase KSI theme `web_name` placeholder.
- `outputMode`: optional output behavior. Omit it or use `themes` for one page per selected KSI theme; use `single` to generate one page with selected themes as sections.
- `template`: optional Handlebars template path relative to `tools/`; defaults to `paths.template`.
- `definitionsHref`: relative link prefix for generated term links.
- `relatedIndicatorsFromRuleDocumentMappingId`: optional `generated.ruleDocuments` mapping id. When set, the KSI page includes only indicators directly referenced by rules included in that rule mapping.
- `emptyBehavior`: `write` keeps an empty page, `skip` omits it when no indicators match.
- `source.collection`: must be `KSI`.
- `source.theme`: one KSI theme key from the rules JSON, such as `CMT`.
- `source.themes`: an array of KSI theme keys, such as `["CMT", "IAM"]`, or `"ALL"` to process every KSI theme.
- `source.classes`: optional certification classes, such as `["B"]`. KSI pages display the selected classes' resolved `force` values; mappings without a class filter display A, B, and C. Class D is not displayed.

KSI pages render **Required Key Security Indicators** before **Optional Key Security Indicators**, retaining theme and individual indicator headings. An indicator is required if any displayed class has `MUST`; otherwise it is optional (`MAY`). Each indicator appears once with labeled class forces and resolved content; differing class content uses class tabs. Empty groups are omitted. Missing or unsupported forces fail generation rather than silently classifying the indicator.

## Generated Rev5 Control Guidance Pages

Add an entry to `generated.controlDocuments` in `config.json`:

```json
{
  "id": "complete-rev5-controls-reference",
  "title": "Rev5 Control Guidance",
  "output": "reference/rev5-control-guidance.md",
  "template": "templates/rev5-controls.hbs",
  "source": {
    "collection": "CTL",
    "families": "ALL"
  }
}
```

Control documents select entries from the rules JSON `CTL` collection and enrich them with family names, control titles, official identifiers, control statements, assignment labels, and catalog version metadata from `paths.oscalCatalogFile`. The generator fails when a selected CTL control or parameter ID is absent from the local OSCAL catalog.

Use `outputMode: "families"` to generate one page per selected control family:

```json
{
  "id": "control-families",
  "output": "reference/control-guidance/{family}.md",
  "outputMode": "families",
  "template": "templates/rev5-controls.hbs",
  "source": {
    "collection": "CTL",
    "families": "ALL"
  }
}
```

Mapping fields:

- `id`: stable identifier for the mapping.
- `title`: optional page H1. Single pages default to `Rev5 Control Guidance`; family pages default to the OSCAL family title.
- `output`: destination path relative to `paths.src`. Family mappings can use `{family}` or `{CTL}` for the slugified OSCAL family title.
- `outputMode`: omit or use `single` for one combined page; use `families` for one page per selected family.
- `template`: optional Handlebars template; defaults to `templates/rev5-controls.hbs`.
- `emptyBehavior`: `write` keeps an empty page and `skip` omits it.
- `source.collection`: must be `CTL`.
- `source.families`: an array of CTL family keys or `"ALL"`.

CTL entries can contain only class metadata. Each control shows **FedRAMP Rev5 Baselines** labels only for classes whose CTL force is `MUST`. Classes with `MAY` are omitted. **Must Be Assessed Annually** labels appear only for classes whose `assess_yearly_by_class` value is true; false values produce no label. Empty label groups are omitted. The full reference and provider guidance pages share this presentation. Tests compare forces with the `FRC-CSF-BSL` control lists and annual flags with `IVV-CSF-AIA`, normalizing base controls and enhancements separately. CTL common and class-specific guidance and parameters remain separate; they do not use FRR/KSI field replacement.

The generated page groups controls under the human-readable NIST family title. Each control includes the NIST statement, catalog and OSCAL versions, FedRAMP guidance, class-specific tabs when `varies_by_class` is present, and FedRAMP parameter IDs, NIST assignment labels, and values.

For normal FedRAMP rule pages, `rev5_controls_list` renders as a collapsible
list grouped by OSCAL family name. Each uppercase, zero-padded source identifier
is looked up in the vendored catalog and displayed with its control title.
Generation fails when a listed family or control is not present in the local
catalog.

## Generated Full Rev5 Control Reference

Add one mapping to `generated.fullControlReferenceDocuments`:

```json
{
  "id": "full-rev5-control-reference",
  "title": "Full Rev5 Control Reference",
  "output": "reference/controls",
  "indexTemplate": "templates/full-rev5-control-reference-index.hbs",
  "familyTemplate": "templates/full-rev5-control-reference-family.hbs",
  "source": {
    "collection": "OSCAL",
    "families": "ALL"
  }
}
```

This mapping generates `index.md` plus one page for each selected OSCAL family.
Without a class filter, this mapping includes every active catalog control
and enhancement. Withdrawn entries are omitted. Add `source.classes: ["B"]`,
`["C"]`, or `["D"]` to generate a class-specific reference containing only controls
with `MUST` for that class. These mappings retain common guidance and parameters,
show only the selected class variants and labels, and omit empty families.
The configured provider class references live under `providers/rev5/{class}/controls/`.

One unfiltered mapping supplies the canonical destinations for rule and KSI
control links. Additional class-filtered mappings do not change those destinations. Each control shows:

- The original NIST statement.
- Class B, C, and D baseline labels derived from CTL `varies_by_class.<class>.force: MUST`, with separate labels for true annual-assessment flags.
- Any root-level or class-specific FedRAMP guidance and parameters from `CTL`.
- A stable control anchor and a corresponding myctrl.tools link.
- An italic statement inside the control quote when no FedRAMP-specific guidance or parameters exist.

Structured `controls` references on rules and KSIs link to this full reference
with hover cards. `rev5_controls_list` links each OSCAL-enriched control name
to the same target.

## Generated Deadline Pages

Add an entry to `generated.deadlineDocuments` in `config.json`:

```json
{
  "id": "provider-important-deadlines",
  "title": "Important Deadlines",
  "output": "providers/updating/deadlines/{type}.md",
  "template": "templates/deadlines.hbs",
  "source": {
    "collection": "FRR",
    "documents": "ALL",
    "ignoreDocuments": ["AGU", "SDR", "REC"],
    "types": ["20x", "rev5"],
    "affects": ["Providers"]
  }
}
```

Deadline documents generate one page per configured type. They read each selected FRR document's `info.short_name`, `info.name`, `info.web_name`, and common or certification-specific `effective` values. The generated table links each combined rule family name and short name, such as `FedRAMP Security Inbox (FSI)`, to the matching rule page for that type. The date columns render `optional_adoption`, `obtain`, `maintain`, and `grace` in that order; when `grace.until_next_assessment` is true, the grace column explains that the deadline is the first FedRAMP independent assessment started after `grace.default`.

Use `{type}` or `{version}` in `output` to place each type page explicitly. Use `source.ignoreDocuments` to remove specific FRR keys after `source.documents` is resolved, including when `source.documents` is `"ALL"`.
Use `source.affects` to omit selected FRR documents that do not contain any rule affecting that audience, such as excluding assessor-only recognition rules from provider deadline pages.

## Generated Tagged Document Summaries

Add an entry to `generated.taggedDocumentSummaries` in `config.json`:

```json
{
  "id": "provider-20x-initial-rules-summary",
  "title": "Initial Certification",
  "output": "providers/20x/initial/index.md",
  "template": "templates/tagged-document-summary.hbs",
  "source": {
    "collection": "FRR",
    "documents": "ALL",
    "types": ["20x"],
    "affects": ["Providers"],
    "tag": "initial",
    "includeAll": true,
    "allPosition": "first"
  }
}
```

Tagged document summaries generate one overview page from FRR documents whose `info.tag` matches `source.tag` or `source.tags`. Each page renders a table of matching rulesets. Ruleset rows link to the generated rule page and use `info.purpose`, followed by an **Applicable Rules** count calculated from the same type, affected-party, and section filters used for the page.

Summary mappings use the same `source.documents`, `source.ignoreDocuments`, `source.types`, `source.affects`, `source.sections`, `source.includeAll`, and `source.allPosition` behavior as generated rule pages. The generated links are resolved from the configured `generated.ruleDocuments` mappings, so summaries follow provider, assessor, and version-specific rule page paths.

## Generated FRR Reference Index

Production generates class indexes only. Complete rulesets appear directly in the Ruleset Reference navigation; its landing page is maintained in `content/reference/index.md`. Trigram collection links can use `page` for a manual page instead of `mappingId` for generated content.

Add an entry to `generated.referenceIndexDocuments` in `config.json`:

```json
{
  "id": "example-ruleset-index",
  "title": "Complete Ruleset Reference",
  "description": "This section contains the entire Consolidated Rules for 2026 as a standalone reference for each ruleset.",
  "purpose": "This content allows folks to see the full rules together without them broken apart by stakeholder.",
  "introduction": "This section of the Consolidated Rules for 2026 contains each complete FedRAMP Ruleset with all related content in a single rule as an overall reference. The individual stakeholder sections of this site contain only the specific rules that apply in different circumstances for different stakeholders, while the reference rulesets are entirely unabridged.",
  "output": "example-reference/index.md",
  "template": "templates/reference-index.hbs",
  "source": {
    "collection": "FRR",
    "documents": "ALL"
  }
}
```

Reference index mappings generate a table of FRR rulesets with links, status, subset and rule counts, and the most recent rule update date. Use `introduction` for the visible narrative text above the table. Use `source.documents: "ALL"` to include every FRR ruleset from the rules JSON; use `source.ignoreDocuments` to remove specific FRR keys after selection.

Use `ruleDocumentMappingId` when the index should link to a generated ruleset mapping that does not live beside the index page. Use `ruleDocumentMappingIds` when one index row should link to multiple generated mappings, such as separate class-specific reference pages. Reference index mappings also support `source.types`, `source.classes`, `source.sections`, `source.affects`, `source.includeAll`, and `source.allPosition` so the table counts and links can match a filtered ruleset reference. Counts and links use subset applicability with explicit per-class membership flags, and omit subsets with no matching rules.

The complete ruleset reference is usually paired with rule document mappings that use `outputMode: "documents"` and `output: "reference/{FRR}.md"` so each FRR ruleset has a standalone generated page. Class-specific reference sections use the same pattern with outputs such as `providers/20x/a/{FRR}.md`.

## Generated Rule Pages

Add an entry to `generated.ruleDocuments` in `config.json`:

```json
{
  "id": "provider-fsi-rules",
  "output": "providers/{type}/rules/{FRR}.md",
  "outputMode": "documents",
  "definitionsHref": "../../../definitions/",
  "rulesHref": "../../../",
  "emptyBehavior": "skip",
  "source": {
    "collection": "FRR",
    "documents": ["FSI"],
    "types": ["20x", "rev5"],
    "affects": ["Providers"],
    "includeAll": true,
    "allPosition": "first"
  }
}
```

Mapping fields:

- `id`: stable identifier for the mapping.
- `title`: page H1. If omitted, the FRR document title is used.
- `output`: destination path relative to `paths.src`. For `outputMode: "documents"`, use `{FRR}` as the lowercase FRR key placeholder.
- `outputMode`: optional output behavior. Omit it or use `single` for one output file; use `documents` to generate one file per selected FRR.
- `template`: optional Handlebars template path relative to `tools/`; defaults to `paths.template`.
- `definitionsHref`: relative link prefix for generated term links.
- `rulesHref`: relative link prefix for `reference_url_web_name` references.
- `linkTargetScope`: optional related-rule link visibility. Use `sameMappingOnly` for complete reference mappings that should not become fallback link targets for stakeholder-specific pages.
- `relatedRulesOutput`: optional companion page path for directly related FRR rules that are referenced by this mapping but are not otherwise included by its filters.
- `relatedRulesTitle`: optional page H1 for the companion related-rules page.
- `relatedRulesGroups`: optional ordered groups for the companion page. Each group supplies a `title` and `sourceRuleIds`; a related rule is assigned to the first group whose source rule references it, so the ordering also resolves overlaps.
- `relatedRulesUngroupedTitle`: optional heading prefix for related rules that are not referenced by a configured group.
- `emptyBehavior`: `write` keeps an empty page, `skip` omits it when no rules match.
- `includeEffectiveDates`: set to `false` to omit the top applicability block.
- `source.document`: one FRR key from the rules JSON, such as `FSI`.
- `source.documents`: an array of FRR keys, such as `["FSI", "ICP"]`, or `"ALL"` to process every FRR.
- `source.ignoreDocuments`: optional array of FRR keys to remove after `source.document` or `source.documents` is resolved.
- `source.types`: one or more certification types, such as `["20x"]` or `["rev5"]`.
- `source.classes`: optional certification classes, such as `["A"]`. When present, generated ruleset pages select rules by subset applicability and explicit class membership flags, omit empty subsets, and resolve effective content for the selected class.
- `source.affects`: optional filter matched against each rule's `affects` list.
- `source.sections`: optional list of subset keys to include, such as `["CSO", "CSX", "CSF"]`.
- `source.includeAll`: include `data.all` rules with each selected type.
- `source.allPosition`: place `data.all` rules `first` or `last`.
- `source.groupBy`: for multi-FRR mappings, `section` keeps source subset sections and `document` groups matches under each FRR document title. Single-FRR mappings always render source subset sections so the page title is not repeated as the first section heading.

Generated rule pages also support selected rich rule metadata:

- `info.flows` and certification-specific flows render as Mermaid activity workflow diagrams above the rules. Flow nodes link to matching rule headings when the flow node label matches a generated rule heading.
- Rule `related` IDs are linked in statements, notes, variants, and following-information lists when the referenced rule appears in a compatible generated page. `linkTargetScope: "sameMappingOnly"` keeps complete reference pages from becoming fallback link targets for stakeholder-specific pages.
- `following_information` renders as numbered items and `following_information_bullets` renders as bullet items.
- `controls` renders links to the generated full Rev5 control reference with hover cards.
- `rev5_controls_list` renders a family-grouped list whose control names link to the generated full reference with hover cards.
- `reference_url_web_name` links a rule reference to another generated ruleset page through `rulesHref`.
- `pain_timeframes` renders a PAIN timeframe table inside applicable rule variants.
- Notification entries render their required human-readable `name` and link form, web, and email targets when possible. Non-link targets remain visible as supporting destination details.

The default template is `templates/template.hbs`, with partials in `templates/partials/`. New templates can use the same view model as the default template: effective entries, flows, sections, requirements, definitions, and requirement metadata such as terms, controls, notes, examples, and references.

## Generated FRR Collection Pages

Add an entry to `generated.frrCollectionDocuments` in `config.json` when selected rules from multiple FRR rulesets should be combined into one page:

```json
{
  "id": "fedramp-responsibilities",
  "title": "FedRAMP's Responsibilities",
  "output": "responsibilities/rules.md",
  "definitionsHref": "../definitions/",
  "rulesHref": "../",
  "emptyBehavior": "skip",
  "source": {
    "collection": "FRR",
    "documents": "ALL",
    "types": ["20x", "rev5"],
    "affects": ["FedRAMP"],
    "sections": ["FRP"],
    "includeAll": true,
    "allPosition": "first"
  }
}
```

FRR collection mappings output a single Markdown page. Each matched FRR ruleset renders as a `##` section with the FRR purpose, then the matching subset description, then the rules selected by `source.affects` and `source.sections`. These collection pages intentionally omit effective-date blocks and activity workflow diagrams.

Mapping fields are the same as generated rule pages except `title` is required, and `outputMode`, `includeEffectiveDates`, and `source.groupBy` are not used.

## Generated Search Exclusions

`generated.search.includedNavigationSections` lists navigation section paths from
`zensical.toml` whose rule, KSI, and control pages remain searchable. The current
section is **Ruleset Reference**, including the **Full Rev5 Control Reference**. Nested entries are included using exact Markdown path matches;
a missing or ambiguous section fails generation.

Other generated FRR, KSI, CTL, and full control reference pages receive
`search.exclude: true` in YAML front matter. Pages remain built and accessible.
Definitions, ruleset indexes, summaries, deadlines, and manual pages are unaffected.
Navigation changes update this selection on the next generation, including during
`bun run dev`. Omitting `generated.search` disables this policy.

## Testing source fidelity

`test-support/sources.ts` (under `scripts/`) takes one in-memory snapshot per test
process of the local rules JSON, configuration, navigation, vendored OSCAL catalog,
and manual content. Fixture loaders return clones; tests never sync or modify the
source files. Restart the test process after changing sources.

Source-contract checks derive record membership and text from those inputs and
mapping filters, independently of `collectArtifacts` view models. They compare
Markdown and rendered HTML, including definitions, rules, indicators, controls,
baselines, deadlines, summary tables, and trigrams. The expected output inventory
comes from source and configuration. Manual copy checks enumerate `content/` first
so missing copies fail, and compare assets byte-for-byte. HTML checks account for
rendering syntax while retaining source wording and punctuation.

Synthetic fixtures remain appropriate for formatting, filtering, escaping and
failure behavior. Do not add fixed production examples or snapshots to these
checks. `source-contract.test.ts` deliberately corrupts outputs to test that the
comparison helpers detect drift. The build integration test explicitly invokes
the full build before inspecting output; fixture builds use temporary directories.
Run `bun run check` for the full gate. The configured Zensical build may need
network access for fonts; a font-download failure is a build-environment failure,
not a reason to weaken content assertions.

## Collapsible navigation exceptions

`project.extra.collapsible_navigation_indexes` in `zensical.toml` lists section index URLs that remain collapsible despite `navigation.sections`. The `overrides/partials/nav-item.html` override keeps their children available despite `navigation.prune` and opens them automatically only when active. The Full Rev5 Control Reference uses this exception. Compare this partial with the installed Zensical version when upgrading the theme.

## Date-aware table rows

Add `<span data-row-date="2027-01-01" hidden></span>` inside a table cell, alongside its normal visible date. The global `overrides/javascripts/date-rows.js` script colors only marked rows; use one marker per row. Invalid dates are ignored.

Dates use the reader's local calendar day. More than 60 days ago is gray Neutral300; the preceding 60 days use Neutral200. Today through 60 days ahead uses Red300 (Alexandria); later dates use Magenta300 (Rosie). CSS blends these accents with the light/dark theme background. Visible dates remain unchanged and usable without JavaScript. Rows refresh on instant navigation, local midnight, and returning to the tab.

For tables with several date columns, wrap date header text in `<span data-date-column>…</span>` and mark the default header with `data-date-default` as well. Place a date marker in each dated cell. Row colors follow the date column selected by Tablesort, or the default column when sorting another column or before sorting. Missing dates in the selected column remain uncolored. The script supplies ISO sort values to keep long-form dates and assessment-based grace dates in chronological order.

`project.extra.expanded_navigation_children` lists class index URLs whose nested navigation groups start expanded. The class itself remains collapsible, and explicit `collapsible_navigation_indexes` exceptions keep their existing behavior.

## LLM exports

Build and preview use `scripts/build-llms.ts` to create `../.zensical-llms.toml` from `../zensical.toml`. The generated configuration lists the Markdown files in `content/` and the Latest Rules download index in navigation order, grouped by `project.extra.llm_sections`. Give each narrative page a unique plain-text frontmatter `description` of 120–160 characters. Zensical uses the description for the HTML page and the build copies it into the corresponding `llms.txt` entry.

Only these indexed pages have Markdown exports and alternate links. The hook in `scripts/llms-preprocess.py` keeps references to HTML-only pages from turning into dead Markdown links. Both `llms.txt` and [Sources for agents](../content/sources/index.md#agents) direct agents to the download manifest and `sources/rules/index.md`.

Build and preview run `scripts/build-llms.ts` to assemble `llms-full.txt` from the manually maintained Markdown in source-path order. Each entry includes its source path, title, and published page URL. Inspect both text files in `../html/` after building. Check the deployed URLs separately when verifying publication.
