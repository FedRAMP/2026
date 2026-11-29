import { expect, test } from "bun:test";
import { copyFile, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { buildSources } from "./build-sources";
import type { RulesDocument } from "./build-markdown";
import { loadToolConfig, resolveToolPath } from "./config";

type Rule = RulesDocument["KSI"][string]["indicators"][string];

// Derive expectations directly from upstream data without the renderer or its helpers.
function effective({ varies_by_class, ...common }: Rule, key: string) {
  const { applicable, ...overrides } = varies_by_class?.[key] ?? {};
  return { ...common, ...overrides };
}

function records(documents: RulesDocument["FRR"]) {
  return Object.entries(documents).flatMap(([doc, { data }]) =>
    Object.entries(data).flatMap(([bucket, groups]) =>
      Object.entries(groups).flatMap(([group, entries]) =>
        Object.entries(entries).map(([id, rule]) => ({
          doc,
          bucket,
          group,
          id,
          rule,
        })),
      ),
    ),
  );
}

test("each download contains the complete effective source records for its framework and class", async () => {
  const config = await loadToolConfig();
  const temp = await mkdtemp(path.join(tmpdir(), "fedramp-downloads-"));
  try {
    config.paths.src = temp;
    const navigation = path.join(temp, "zensical.toml");
    await copyFile(resolveToolPath(config.paths.zensicalConfig), navigation);
    config.paths.zensicalConfig = navigation;
    const raw = await readFile(resolveToolPath(config.paths.rulesFile), "utf8");
    const source: RulesDocument = JSON.parse(raw);
    const version = source.info!.version!;
    await buildSources(config);
    const out = path.join(temp, "sources/latest");
    const read = (name: string) => readFile(path.join(out, name), "utf8");
    const datasets = ["consolidated-rules", "definitions"];
    const names = await readdir(out);
    const index = await readFile(path.join(temp, "sources/rules.md"), "utf8");
    for (const name of names.filter((name) => name.endsWith(".json"))) {
      expect(index).toContain(`](latest/${name})`);
    }

    for (const name of names.filter((name) => name.endsWith(".json") && !name.endsWith("-min.json"))) {
      expect(await read(name.replace(/\.json$/, "-min.json"))).toBe(JSON.stringify(JSON.parse(await read(name))));
    }
    expect(await read(`fedramp-consolidated-rules.json`)).toBe(raw);
    expect(
      JSON.parse(await read(`fedramp-definitions.json`)).FRD,
    ).toEqual(source.FRD);
    const all = records(source.FRR);
    const keyed = (entries: typeof all) =>
      Object.fromEntries(
        entries.map(({ doc, bucket, group, id, rule }) => [
          [doc, bucket, group, id].join("/"),
          rule,
        ]),
      );
    for (const type of ["20x", "rev5"] as const) {
      for (const key of type === "20x" ? "abcd" : "bcd") {
        datasets.push(`providers-${type}-class-${key}-rules`);
        const file: RulesDocument = JSON.parse(
          await read(
            `fedramp-providers-${type}-class-${key}-rules.json`,
          ),
        );
        expect(Object.keys(file).sort()).toEqual(
          ["info", "FRR", type === "20x" ? "KSI" : "CTL"].sort(),
        );
        const expected = all
          .filter(({ doc, bucket, group, rule }) => {
            const info = source.FRR[doc]!.info;
            const subset =
              info[type]?.subsets?.[group] ?? info.subsets?.[group];
            const scope = subset?.applicability;
            return (
              (bucket === "all" || bucket === type) &&
              rule.affects?.includes("Providers") &&
              (!scope?.affects?.length ||
                scope.affects.includes("Providers")) &&
              scope?.types?.some((t) => t.toLowerCase() === type) &&
              (rule.varies_by_class?.[key]?.applicable ??
                scope.classes?.includes(key.toUpperCase()))
            );
          })
          .map((entry) => ({ ...entry, rule: effective(entry.rule, key) }));
        expect(keyed(records(file.FRR))).toEqual(keyed(expected));
        for (const { doc, group } of expected) {
          const original = source.FRR[doc]!.info;
          const exported = file.FRR[doc]!.info;
          const subset =
            original[type]?.subsets?.[group] ?? original.subsets?.[group];
          const actual =
            exported[type]?.subsets?.[group] ?? exported.subsets?.[group];
          expect(actual).toEqual({
            ...subset,
            applicability: {
              ...subset?.applicability,
              types: [type === "20x" ? "20x" : "Rev5"],
              classes: [key.toUpperCase()],
            },
          });
          expect(exported[type === "20x" ? "rev5" : "20x"]).toBeUndefined();
          expect(exported[type]?.effective ?? exported.effective).toEqual(
            original[type]?.effective ?? original.effective,
          );
        }
        if (type === "20x") {
          const expectedThemes = structuredClone(source.KSI);
          for (const theme of Object.values(expectedThemes))
            for (const [id, indicator] of Object.entries(theme.indicators))
              theme.indicators[id] = effective(indicator, key);
          expect(file.KSI).toEqual(expectedThemes);
        } else {
          const expectedControls: RulesDocument["CTL"] = {};
          for (const [family, entries] of Object.entries(source.CTL)) {
            for (const [id, control] of Object.entries(entries)) {
              if (!Object.hasOwn(control.varies_by_class ?? {}, key)) continue;
              (expectedControls[family] ??= {})[id] = {
                ...control,
                varies_by_class: { [key]: control.varies_by_class![key]! },
                assess_yearly_by_class: {
                  [key]: control.assess_yearly_by_class![key]!,
                },
              };
            }
          }
          expect(file.CTL).toEqual(expectedControls);
        }
      }
    }
    const expectedNames = datasets.flatMap((dataset) => [
      `fedramp-${dataset}.json`,
      `fedramp-${dataset}-min.json`,
    ]);
    expect(names.sort()).toEqual(expectedNames.sort());
    expect(await readdir(path.join(temp, "sources")).then(names => names.filter(name => name.endsWith(".md")))).toEqual(["rules.md"]);
    for (const name of expectedNames) {
      const pinned = name.replace(/(-min)?\.json$/, `-${version}$1.json`);
      expect(await readFile(path.join(temp, "sources", version, pinned), "utf8")).toBe(await read(name));
    }
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});

test("force never filters exports, and regeneration preserves the last successful release on input errors", async () => {
  const config = await loadToolConfig();
  const temp = await mkdtemp(path.join(tmpdir(), "fedramp-release-"));
  try {
    config.paths.src = temp;
    const navigation = path.join(temp, "zensical.toml");
    await copyFile(resolveToolPath(config.paths.zensicalConfig), navigation);
    config.paths.zensicalConfig = navigation;
    config.paths.rulesFile = path.join(temp, "rules.json");
    const yaml = path.join(temp, "CHANGELOG.yml");
    const out = path.join(temp, "sources/latest");
    const read = (name: string) => readFile(path.join(out, name), "utf8");
    const forces = ["MUST NOT", "SHOULD", "SHOULD NOT", "FUTURE", undefined];
    const entries = Object.fromEntries(
      forces.map((force, i) => [
        String(i),
        { force, affects: ["Agencies", "Providers"] },
      ]),
    );
    const variants = Object.fromEntries(
      forces.map((force, i) => [
        String(i),
        {
          guidance: ["common"],
          varies_by_class: { b: { force, guidance: ["specific"] } },
          assess_yearly_by_class: { b: false },
        },
      ]),
    );
    const source = {
      info: { version: "v1", last_updated: "2026-01-01" },
      FRD: {},
      FRR: {
        DOC: {
          info: {
            subsets: {
              ONE: {
                applicability: {
                  types: ["20x", "Rev5"],
                  classes: ["B"],
                  affects: ["Providers", "Agencies"],
                },
              },
            },
          },
          data: {
            all: { ONE: { ...entries, agencyOnly: { affects: ["Agencies"] } } },
          },
        },
      },
      KSI: { theme: { indicators: entries } },
      CTL: { family: variants },
    };
    await writeFile(config.paths.rulesFile, JSON.stringify(source));
    await writeFile(
      yaml,
      "fedramp-consolidated-rules:\n  - version: v1\n    rules: ['First release']",
    );
    await buildSources(config);
    expect(await readFile(path.join(temp, "sources/rules.md"), "utf8")).toContain("- First release");
    for (const type of ["20x", "rev5"]) {
      const file = JSON.parse(
        await read(`fedramp-providers-${type}-class-b-rules.json`),
      );
      expect(file.FRR.DOC.data.all.ONE).toEqual(
        JSON.parse(JSON.stringify(entries)),
      );
      if (type === "20x")
        expect(file.KSI.theme.indicators).toEqual(
          JSON.parse(JSON.stringify(entries)),
        );
      else
        expect(file.CTL.family).toEqual(JSON.parse(JSON.stringify(variants)));
    }
    await writeFile(
      path.join(out, "fedramp-20x-class-b-rules-v1-min.json"),
      "{}",
    );
    const firstIndex = await readFile(path.join(temp, "sources/rules.md"), "utf8");
    await writeFile(yaml, "[");
    await expect(buildSources(config)).rejects.toThrow();
    expect(await readFile(path.join(temp, "sources/rules.md"), "utf8")).toBe(firstIndex);
    source.info.version = "v2";
    await writeFile(yaml, "fedramp-consolidated-rules: []");
    await writeFile(config.paths.rulesFile, JSON.stringify(source));
    await buildSources(config);
    const nav = await readFile(navigation, "utf8");
    expect(nav).toContain('"Latest Rules (v2)"');
    expect(nav).not.toContain('"sources/v2.md"');
    await buildSources(config);
    expect(await readFile(navigation, "utf8")).toBe(nav);
    expect(JSON.parse(await read("fedramp-consolidated-rules.json")).info.version).toBe("v2");
    expect(await readFile(path.join(temp, "sources/rules.md"), "utf8")).toContain("No changelog entry is available");
    expect((await readdir(out)).some((name) => name.includes("-v1"))).toBe(
      false,
    );
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});

test("release rules sort by scope and link each leading current identifier", async () => {
  const temp = await mkdtemp(path.join(tmpdir(), "fedramp-changelog-"));
  try {
    const config = await loadToolConfig();
    config.paths.src = temp;
    const navigation = path.join(temp, "zensical.toml");
    await copyFile(resolveToolPath(config.paths.zensicalConfig), navigation);
    config.paths.zensicalConfig = navigation;
    config.paths.rulesFile = path.join(temp, "rules.json");
    await writeFile(
      config.paths.rulesFile,
      JSON.stringify({
        info: { version: "v1", last_updated: "2026-01-01" },
        FRD: { data: { all: { "FRD-ABC": { term: "Example term" } } } },
        FRR: {
          DOC: {
            info: { web_name: "example" },
            data: {
              all: {
                SUB: {
                  "DOC-SUB-ABC": { name: "Example rule" },
                  "DOC-SUB-ZZZ": { name: "Last rule" },
                },
              },
            },
          },
        },
        KSI: {},
        CTL: {},
      }),
    );
    await writeFile(
      path.join(temp, "CHANGELOG.yml"),
      JSON.stringify({
        "fedramp-consolidated-rules": [
          {
            version: "v1",
            rules: [
              "FRD-ABC: Updated.",
              "DOC-SUB-ZZZ (Last rule): See DOC-SUB-ABC.",
              "DOC-SUB: Subset update.",
              "DOC-SUB-OLD (Retired rule): Removed.",
              "DOC-SUB-ABC (Original title) and DOC-SUB-ZZZ changed.",
              "DOC: Collection update.",
              "Several rules changed.",
            ],
            tooling: ["Tooling update."],
            schema: ["Schema update."],
          },
        ],
      }),
    );
    await buildSources(config);
    const index = await readFile(
      path.join(temp, "sources/rules.md"),
      "utf8",
    );
    expect(index.split("### Rules\n\n")[1]).toEqual(
      [
        "- Several rules changed.",
        "- DOC: Collection update.",
        "- DOC-SUB: Subset update.",
        "- [DOC-SUB-ABC (Original title)](../reference/example.md#example-rule){ data-preview } and [DOC-SUB-ZZZ (Last rule)](../reference/example.md#last-rule){ data-preview } changed.",
        "- DOC-SUB-OLD (Retired rule): Removed.",
        "- [DOC-SUB-ZZZ (Last rule)](../reference/example.md#last-rule){ data-preview }: See DOC-SUB-ABC.",
        "- [FRD-ABC (Example term)](../definitions.md#example-term){ data-preview }: Updated.",
        "",
        "### Schema",
        "",
        "- Schema update.",
        "",
      ].join("\n"),
    );
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});
