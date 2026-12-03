---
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

### Read the Narrative Guidance

For a branch review or an unpublished page, read the Markdown under `content/` at the site revision under review. On deployments that include the narrative exports, use the [page index](https://www.fedramp.gov/2026/llms.txt) to find a page or search the [full narrative text](https://www.fedramp.gov/2026/llms-full.txt). The full text contains the manually maintained pages in source-path order. Each entry gives the source path, title, and published URL. Cite the page at that URL. If the exports are unavailable, use the source Markdown from the corresponding site revision.

### Look Up a Record

If you already have the JSON for the release in question, look up the record directly. The consolidated dataset contains requirements (`FRR`), definitions (`FRD`), indicators (`KSI`), and Rev5 control metadata (`CTL`, when present). For effective dates, read the enclosing ruleset’s effective metadata along with any dates on the rule or class entry.

For example, this command retrieves rule `AFC-FRP-VRE` from the consolidated dataset.

```sh
jq -e '.FRR.AFC.data.all.FRP["AFC-FRP-VRE"]' rules.json
```

Read the record with its enclosing metadata. Cite the release name, stable ID, and JSON path. For the CR26.v33 dataset used in this branch, see the rules repository’s [interpretation guidance](https://github.com/FedRAMP/rules/blob/fe306bed392e772e2e77f7db8e2a626f779a0fcc/AGENTS.md#interpret-a-rule) and [consolidated JSON Schema](https://github.com/FedRAMP/rules/blob/fe306bed392e772e2e77f7db8e2a626f779a0fcc/schemas/fedramp-consolidated-rules.schema.json). When validating another revision, use the schema from that rules commit or the schema bundled with its formal release ZIP.

### Download the Consolidated Rules

Use the [Latest Rules page](rules.md) for the release included in this site build. It lists the complete dataset, definitions, and provider profiles by certification type and class. A branch build uses its selected rules checkout. Upstream `FedRAMP/rules` `main` contains the latest source and can differ from the website. For the deployed version, check the metadata in the site download when available.

The following example fetches the consolidated JSON from a deployment that provides the [latest minified download](https://www.fedramp.gov/2026/sources/latest/fedramp-consolidated-rules-min.json). It prints the metadata and the URL for that same release. For example, baseline `"CR26"` and version `"33"` give the release name `CR26.v33`.

```sh
base=https://www.fedramp.gov/2026/sources
curl --fail --location --silent --show-error "$base/latest/fedramp-consolidated-rules-min.json" -o rules.json
jq -e '.info | {baseline: .meta.baseline, version, last_updated}' rules.json
release=$(jq -er '.info | "\(.meta.baseline).v\(.version)"' rules.json)
printf '%s/%s/fedramp-consolidated-rules-%s-min.json\n' "$base" "$release" "$release"
```
