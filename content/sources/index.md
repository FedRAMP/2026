---
description: "Find JSON rules, provider profiles, definitions, and guidance for people and AI agents on selecting a FedRAMP release and citing its records."
tags:
  - Guidance
picto:
  source: person
---

# Source Data

## Background for Humans

This site contains narratives that have been written for humans along with a simple set of human-readable rules. It's important for folks to remember that the rules are generated dynamically from machine-readable source and that this site is intended **only** for easy/quick reference at the beginning of your FedRAMP journey - once you start taking any steps to prepare for a FedRAMP Certification, you should work directly from the original machine-readable rules using a GRC engineering approach.

It is effectively impossible for a human to keep the scope of all applicable FedRAMP rules in mind and to track completeness based on this site. Use the machine-readable rules!

### Latest Versions of Source Data

The best place to start with the machine-readable rules is to grab an appropriate version for your target FedRAMP Certification Type and Class from the [Latest Rules](rules.md) page.

Older versions are available for reference.

### FedRAMP Rules on GitHub

If you want to get more directly involved behind the scenes and monitor development of the rules themselves, they can be found on GitHub in the [FedRAMP/rules](https://github.com/FedRAMP/rules) repository.

## AGENTS

### Choose a rules download

Open the [Latest Rules Markdown index](https://www.fedramp.gov/2026/sources/rules/index.md) or the [JSON manifest](https://www.fedramp.gov/2026/sources/latest/manifest.json). The manifest includes the release, schema URL, file sizes, approximate token counts, and SHA-256 checksums. Identify the affected party, certification type, class, path, and date relevant to the question.

Auto-generated rule, KSI, definition, and Rev5 control pages do not publish Markdown mirrors; use the JSON files listed in `manifest.json` or `sources/rules/index.md` instead.

| Question | Download |
| --- | --- |
| Which rules apply to a provider with a known certification type and class? | Select the provider profile for that type and class. It contains the rules selected by the exporter for that profile. Check the remaining path, timing, and other conditions in each record. |
| How does FedRAMP define a term? | Use the definitions file from the same release. Provider profiles omit definitions. |
| What applies to an agency or another actor? How do rules differ across profiles? | Use the complete consolidated rules. Follow the [rules interpretation guide](https://github.com/FedRAMP/rules/blob/main/AGENTS.md#interpret-a-rule) for applicability, class overrides, and effective dates. |

Formatted and minified files contain the same data. Record the release as `info.meta.baseline` + `.v` + `info.version`, along with `info.last_updated`. Check that related downloads have the same release. For a historical release, use its versioned files or [release ZIP](https://github.com/FedRAMP/rules/releases). To validate the consolidated dataset, use the schema from that release or the matching rules commit.

### Look Up a Record

For example, download the minified 20x Class A provider profile linked on Latest Rules. Confirm the profile metadata and look up the security inbox rule with its ruleset and subset metadata.

```sh
curl -fsSL https://www.fedramp.gov/2026/sources/latest/fedramp-providers-20x-class-a-rules-min.json -o profile.json
jq -e '.info | {release: (.meta.baseline + ".v" + .version), last_updated, profiles: .meta.profiles}' profile.json
jq -e '.FRR.AFC | {status: .info.status, effective: .info.effective,
  subset: .info.subsets.CSO, rule: .data.all.CSO["AFC-CSO-INB"]} | select(.rule != null)' profile.json
```

Read the statement, force, audience, conditions, and supporting information together. In an answer about the provider’s inbox obligation, cite the release printed above, rule ID `AFC-CSO-INB`, and path `.FRR.AFC.data.all.CSO["AFC-CSO-INB"]` in the 20x Class A file.

### Read the Narrative Guidance

Use the [page index](https://www.fedramp.gov/2026/llms.txt) to find a page, or search the [full narrative text](https://www.fedramp.gov/2026/llms-full.txt). Each full-text entry identifies the source file, title, and published page URL.

Use narrative pages to explain the process and JSON records to establish obligations. For example, cite the [20x provider overview](../providers/20x/index.md) when explaining how a provider selects its class reference, and the profile record above when stating what that provider must do about its inbox. If the sources appear to disagree, identify the page and the versioned rule and describe the difference.

For a branch review, read the Markdown under `content/` at the site revision under review alongside the rules revision used for that build. The [website source](https://github.com/FedRAMP/2026/tree/main/content) and [consolidated rules source](https://github.com/FedRAMP/rules/tree/main) track development on `main`. Use the site download’s metadata to identify the rules served by a particular build.
