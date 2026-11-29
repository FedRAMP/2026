# Reproducing the FedRAMP JSON downloads

Start with one release of `tools/rules/fedramp-consolidated-rules.json`. Build each export independently from that document. A rule can resolve to different content in different classes, so keep the input intact as you build each output. All data needed for the JSON exports comes from the consolidated JSON. The changelog supplies release notes for the download page.

## Choose the dataset

| Dataset | Targets | Top-level output |
| --- | --- | --- |
| Complete consolidated rules | One per release | Entire input document, including all metadata and collections |
| Definitions | One per release | `info` and the entire `FRD` collection, including all type buckets |
| 20x provider rules | Classes A, B, C, D | `info`, `FRR`, `KSI` |
| Rev5 provider rules | Classes B, C, D | `info`, `FRR`, `CTL` |

For definitions, copy the release-level `info` and remove `default_artifacts`. For a provider export, copy the same metadata. If the input supplies a `default_artifacts` object, include a filtered copy under its original key. Keep the `FRR` entry for either type and the `KSI` entry for 20x only. An existing map with no matching keys becomes `{}`. An absent map stays absent. Preserve the selected entries' values as supplied.

Use lowercase type keys (`20x`, `rev5`) for object lookups and filenames. The corresponding strings in `applicability.types` are exactly `20x` and `Rev5`. Class keys in `varies_by_class` and `assess_yearly_by_class` are lowercase. The class label written to subset metadata is uppercase.

## FRR: select provider rules

For each ruleset at `FRR[rulesetId]`, visit the rules in `data.all` and then `data[typeKey]`. Treat a missing bucket as empty. Each bucket maps subset IDs to objects keyed by rule ID. Apply the same checks to both buckets, including rules under `all`.

1. **Resolve the subset.** Look up the subset ID in `info[typeKey].subsets` first, then in `info.subsets` if the selected type has no entry for that ID. A type-specific entry replaces the entire common subset for this lookup. Read `applicability` from that entry alone.
2. **Check type and audience.** The subset's `applicability.types` must contain the exact type label. A missing subset, missing type list, or empty type list therefore excludes the subset. If `applicability.affects` is present and nonempty, it must contain `Providers`. Independently, each rule's own `affects` must contain `Providers`. A missing or empty rule-level list excludes the rule. A rule that also names other parties can still qualify.
3. **Check class membership.** Read `rule.varies_by_class[classKey].applicable`. Boolean `true` includes the rule for this class and `false` excludes it. Otherwise, inherit membership from the subset's `applicability.classes`, comparing class labels case-insensitively and treating a missing list as empty. The flag changes only the class decision. The type and audience checks still apply.
4. **Write the resolved rule.** Apply the field replacement procedure below. Keep the original ruleset ID, bucket, subset ID, and rule ID. Preserve `all` and the type bucket separately, even when they contain the same subset. Omit empty subsets, buckets, and rulesets. If no rulesets qualify, emit `"FRR": {}`.

Selection uses only the checks above. Force, document status, path, and effective dates do not filter the export. Preserve the effective force exactly as supplied, including when it is absent.

### FRR ruleset metadata

Write each retained ruleset as `{ "info": ..., "data": ... }`. Copy its common `info` fields and the selected type's metadata block when present. Drop the other type's block. Collect the subset IDs retained in **either** output bucket. If the common or selected type metadata has a `subsets` map, filter each map independently to that set of IDs. Keep each surviving subset's own fields and applicability metadata, replacing only `applicability.types` and `applicability.classes` with single-element arrays for the target. For example, a Rev5 Class B export writes `["Rev5"]` and `["B"]`. Keep an existing subset map even if filtering leaves it empty.

### Resolve class-specific content for FRR and KSI

Copy the common record and remove `varies_by_class` from the copy. Read the selected class variant from the original record. For each field below, replace the common value only when the variant explicitly contains that field. A missing variant or field leaves the common value in place. Copy the entire field value, including an empty array or object. Arrays and objects receive no recursive merge.

```text
statement
following_information
following_information_bullets
force
notes
schema
note
artifacts
timeframe_type
timeframe_num
timeframe_num_min
timeframe_num_max
rev5_controls_list
pain_timeframes
effective_date
```

These are the only fields copied from the variant. The variant's `applicable` flag has already served its purpose in FRR selection. Other common record fields, including `affects`, pass through unchanged.

For example, suppose a provider subset lists Class A and permits 20x. A provider rule in that subset has common `force: "SHOULD"` and a Class B variant `{"applicable": true, "force": "MUST", "following_information_bullets": []}`. The 20x B export includes the rule with `force: "MUST"`, an empty bullet list, and no `varies_by_class`. The 20x A export inherits the common force and bullets if it has no A variant.

## KSI: resolve every 20x indicator

Copy every theme at `KSI[themeId]` and preserve its metadata. Rebuild its `indicators` map with every original indicator ID, applying the FRR/KSI field replacement procedure to each record. The exporter applies no audience, force, or class membership test to indicators. An indicator without a variant for the target class still appears with its common content. Preserve empty themes and indicator maps.

## CTL: select Rev5 controls with a class variant

For each `CTL[familyId][controlId]`, look up `control.varies_by_class[classKey]`. Skip the control if there is no variant object for the class. An empty variant object qualifies. For every selected control, require `assess_yearly_by_class[classKey]` to be a JSON boolean. Preserve `false` as well as `true`. A missing or non-boolean flag on a selected control fails the export.

Copy the control and replace its two class maps with one-entry maps. Keep the full selected variant nested under `varies_by_class[classKey]` and the annual assessment flag under `assess_yearly_by_class[classKey]`. Preserve every other control field. Keep the original family and control IDs, omit families with no selected controls, and emit `"CTL": {}` if none qualify or the source has no `CTL` collection.

## Filenames, serialization, and verification

Use the stems `fedramp-consolidated-rules`, `fedramp-definitions`, and `fedramp-providers-{typeKey}-class-{classKey}-rules`. Write each dataset in both forms:

| Location | Formatted | Minified |
| --- | --- | --- |
| `sources/latest/` | `{stem}.json` | `{stem}-min.json` |
| `sources/{version}/` | `{stem}-{version}.json` | `{stem}-{version}-min.json` |

Use `info.version` for the versioned path. Both locations receive identical bytes for a given form. The formatted complete export preserves the original UTF-8 file text. For other formatted exports the reference encoder uses `JSON.stringify(data, null, 2) + "\n"`. All minified exports use `JSON.stringify(data)` with no trailing newline.

To verify a port, run the following from `tools/` against the same input release. Compare each ported dataset as parsed JSON with its counterpart in `../src/sources/latest/`. Object key order has no effect on that comparison. Array order, missing fields, empty containers, and boolean values do.

```sh
bun run scripts/build-sources.ts
bun test scripts/build-sources.test.ts
```

The exporter defines dataset selection, metadata, and filenames. Its shared class helper defines the field list and class membership fallback. The tests derive expected records from the local rules source. [Exporter](scripts/build-sources.ts) · [Class helpers](scripts/class-content.ts) · [Export tests](scripts/build-sources.test.ts)
