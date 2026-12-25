import { expect, test } from "bun:test";
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { parse } from "smol-toml";
import { get_encoding } from "tiktoken";
import { buildSources } from "./build-sources";
import type { RulesDocument } from "./build-markdown";
import { loadToolConfig, resolveToolPath } from "./config";

async function fixtureExporter(root: string, script = 'console.log("{}")') {
  const dir = path.join(root, "tools");
  await mkdir(dir, { recursive: true });
  await mkdir(path.join(root, "schemas"), { recursive: true });
  await writeFile(path.join(root, "schemas/fedramp-consolidated-rules.schema.json"), "{}");
  await writeFile(path.join(dir, "export-profile.ts"), script);
}

test("definitions and all provider downloads match the rules CLI", async () => {
  const config = await loadToolConfig();
  const temp = await mkdtemp(path.join(tmpdir(), "fedramp-downloads-"));
  try {
    config.paths.src = temp;
    const navigation = path.join(temp, "zensical.toml");
    await copyFile(resolveToolPath(config.paths.zensicalConfig), navigation);
    config.paths.zensicalConfig = navigation;
    const raw = await readFile(resolveToolPath(config.paths.rulesFile), "utf8");
    const source: RulesDocument = JSON.parse(raw);
    const releaseName = `${source.info!.meta!.baseline}.v${source.info!.version}`;
    await buildSources(config);
    const out = path.join(temp, "sources/latest");
    const read = (name: string) => readFile(path.join(out, name), "utf8");
    const manifest = JSON.parse(await read("manifest.json"));
    const datasets = new Map([
      ["consolidated-rules", manifest.consolidated],
      ["definitions", manifest.definitions],
    ]);
    const names = (await readdir(out)).filter((name) => name !== "manifest.json");
    const index = await readFile(path.join(temp, "sources/rules.md"), "utf8");
    for (const name of [...names, "manifest.json"]) {
      expect(index).toContain(`](latest/${name})`);
    }

    for (const name of names.filter((name) => name.endsWith(".json") && !name.endsWith("-min.json"))) {
      expect(await read(name.replace(/\.json$/, "-min.json"))).toBe(JSON.stringify(JSON.parse(await read(name))));
    }
    expect(await read(`fedramp-consolidated-rules.json`)).toBe(raw);
    const script = resolveToolPath("rules/tools/export-profile.ts");
    const definitions = await Bun.$`${process.execPath} ${script} definitions`.quiet();
    expect(await read("fedramp-definitions.json")).toBe(definitions.text());
    const profileKeys: string[] = [];
    for (const [type, classes] of Object.entries(source.info!.meta!.profiles!)) {
      for (const key of classes) {
        const dataset = `providers-${type}-class-${key}-rules`;
        profileKeys.push(`${type}-${key}`);
        datasets.set(dataset, manifest.profiles[`${type}-${key}`]);
        const direct = await Bun.$`${process.execPath} ${script} ${type} ${key.toUpperCase()}`.quiet();
        expect(await read(`fedramp-${dataset}.json`)).toBe(direct.text());
      }
    }
    expect(Object.keys(manifest.profiles).sort()).toEqual(profileKeys.sort());
    const project = parse(await readFile(navigation, "utf8")).project as { site_url: string };
    const expectedNames: string[] = [];
    const tokenizer = get_encoding("o200k_base");
    for (const [dataset, pair] of datasets) {
      for (const [format, suffix] of [["formatted", ""], ["minified", "-min"]] as const) {
        const name = `fedramp-${dataset}${suffix}.json`;
        expectedNames.push(name);
        const contents = await readFile(path.join(out, name));
        expect(pair[format]).toEqual({
          url: new URL(`sources/latest/${name}`, project.site_url).href,
          bytes: contents.byteLength,
          approx_tokens: tokenizer.encode_ordinary(contents.toString()).length,
          sha256: Bun.CryptoHasher.hash("sha256", contents, "hex"),
        });
      }
    }
    tokenizer.free();
    expect(names.sort()).toEqual(expectedNames.sort());
    expect(manifest.release).toBe(releaseName);
    expect(manifest.last_updated).toBe(source.info!.last_updated);
    expect(manifest.baseline).toBe(source.info!.meta!.baseline);
    expect(manifest.version).toBe(source.info!.version);
    expect(await readdir(path.join(temp, "sources")).then(names => names.filter(name => name.endsWith(".md")))).toEqual(["rules.md"]);
    for (const name of expectedNames) {
      const pinned = name.replace(/(-min)?\.json$/, `-${releaseName}$1.json`);
      expect(await readFile(path.join(temp, "sources", releaseName, pinned), "utf8")).toBe(await read(name));
    }
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});

test("regeneration preserves the last successful release on exporter and changelog errors", async () => {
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
    await fixtureExporter(temp);
    const source = {
      info: { meta: { baseline: "TEST" }, version: "01", last_updated: "2026-01-01" },
      FRD: {}, FRR: {}, KSI: {}, CTL: {},
    };
    await writeFile(config.paths.rulesFile, JSON.stringify(source));
    await writeFile(
      yaml,
      "fedramp-consolidated-rules:\n  - version: TEST.v01\n    rules: ['First release']",
    );
    await buildSources(config);
    expect(await readFile(path.join(temp, "sources/rules.md"), "utf8")).toContain("- First release");
    await writeFile(path.join(out, "index.html"), "legacy standalone page");
    await writeFile(path.join(out, "index.md"), "legacy Markdown page");
    await writeFile(
      path.join(out, "fedramp-20x-class-b-rules-v1-min.json"),
      "{}",
    );
    for (const suffix of ["", "-min"]) {
      await writeFile(path.join(out, `fedramp-providers-20x-class-d-rules${suffix}.json`), "{}");
      await writeFile(path.join(temp, "sources/TEST.v01", `fedramp-providers-20x-class-d-rules-TEST.v01${suffix}.json`), "{}");
    }
    const firstIndex = await readFile(path.join(temp, "sources/rules.md"), "utf8");
    await writeFile(yaml, "[");
    await expect(buildSources(config)).rejects.toThrow();
    expect(await readFile(path.join(temp, "sources/rules.md"), "utf8")).toBe(firstIndex);
    source.info.version = "02";
    await writeFile(yaml, "fedramp-consolidated-rules: []");
    await writeFile(config.paths.rulesFile, JSON.stringify(source));
    for (const [failure, message] of [
      ['console.error("schema failure"); process.exit(2)', /rev5 Class D.*exit 2.*schema failure/],
      ['console.error("bad payload"); console.log("broken")', /Invalid JSON.*rev5 Class D[\s\S]*bad payload/],
    ] as const) {
      await fixtureExporter(temp, `if (Bun.argv.slice(2).join(" ") === "rev5 D") { ${failure} } else { console.log('{"updated":true}') }`);
      await expect(buildSources(config)).rejects.toThrow(message);
      expect(await read("fedramp-providers-20x-class-a-rules.json")).toBe("{}\n");
      expect(await readFile(path.join(temp, "sources/rules.md"), "utf8")).toBe(firstIndex);
      expect(await readdir(path.join(temp, "sources"))).not.toContain("TEST.v02");
    }
    await fixtureExporter(temp);
    await buildSources(config);
    expect((await readdir(out)).filter((name) => !name.endsWith(".json"))).toEqual([]);
    for (const directory of [out, path.join(temp, "sources/TEST.v01"), path.join(temp, "sources/TEST.v02")])
      expect((await readdir(directory)).filter((name) => name.includes("20x-class-d"))).toEqual([]);
    const nav = await readFile(navigation, "utf8");
    expect(nav).toContain('"Latest Rules (TEST.v02)"');
    expect(nav).not.toContain('"sources/TEST.v02.md"');
    await buildSources(config);
    expect(await readFile(navigation, "utf8")).toBe(nav);
    expect(JSON.parse(await read("fedramp-consolidated-rules.json")).info.version).toBe("02");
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
        info: { meta: { baseline: "TEST" }, version: "01", last_updated: "2026-01-01" },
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
            version: "TEST.v01",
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
    await fixtureExporter(temp);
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
