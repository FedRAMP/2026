import { exportProfile, publishedProviderClasses } from "./profile-export";
import { existsSync } from "node:fs";
import { readFile, readdir, unlink } from "node:fs/promises";
import path from "node:path";
import Handlebars from "handlebars";
import { parse as parseToml } from "smol-toml";
import { downloadCells, manifestDownloads, providerDownload, providerTable, ruleDownloads, type ProviderDownload } from "./rule-downloads";
import {
  buildKsiIndex,
  buildRuleIndex,
  pictographSpan,
  renderRuleDocumentOutput,
  slugifyTerm,
  type RulesDocument,
} from "./build-markdown";
import {
  loadToolConfig,
  resolveToolPath,
  type ToolConfig,
} from "./config";
import { writeIfChanged } from "./write-if-changed";

const latestDirectory = "sources/latest";
const ownedDownload =
  /^fedramp-(?:consolidated-rules|definitions|(?:providers-)?(?:20x|rev5)-class-[a-d]-rules)(?:-[a-zA-Z0-9][a-zA-Z0-9._-]*)?\.json$/;

function changelogRules(
  lines: string[],
  rules: RulesDocument,
  config: ToolConfig,
  directory: string,
) {
  const targets = new Map<string, { name: string; href: string }>();
  function target(id: string, name: string, page: string, anchor: string) {
    targets.set(id, {
      name,
      href: path.posix.relative(directory, page) + "#" + anchor,
    });
  }
  const generated = config.generated;
  const reference = generated.ruleDocuments.find(
    (m) => m.id === "complete-ruleset-reference",
  );
  const ksi = generated.ksiDocuments?.find(
    (m) => m.id === "complete-ksi-reference",
  );
  const definitions = generated.definitionDocuments?.find(
    (m) => m.id === "fedramp-definitions",
  );
  if (reference) {
    for (const entry of buildRuleIndex(rules).values()) {
      const page = renderRuleDocumentOutput(
        reference,
        rules.FRR[entry.documentKey]!.info.web_name,
      );
      target(entry.id, entry.name, page, entry.anchorId);
    }
  }
  if (ksi) {
    for (const entry of buildKsiIndex(rules).values())
      target(entry.id, entry.name, ksi.output, entry.anchorId);
  }
  if (definitions) {
    for (const bucket of Object.values(rules.FRD.data ?? {}))
      for (const [id, entry] of Object.entries(bucket))
        target(id, entry.term, definitions.output, slugifyTerm(entry.term));
  }

  const roots = new Set([
    "FRR",
    "FRD",
    "KSI",
    "CTL",
    ...Object.keys(rules.FRR),
  ]);
  const leadingId = /^([A-Z]{3}(?:-[A-Z0-9]{3}){0,2})(?![\w-])/;
  const entries = lines.map((line) => {
    const first = leadingId.exec(line)?.[1];
    if (!first || !roots.has(first.split("-")[0]!))
      return { rank: 0, id: "", text: line };
    const rank = first.startsWith("FRD-") ? 3 : first.split("-").length;
    if (rank < 3) return { rank, id: first, text: line };

    // Only the opening list identifies the subject. Preserve IDs mentioned later in the prose.
    let offset = 0;
    let text = "";
    while (true) {
      const match =
        /^([A-Z]{3}(?:-[A-Z0-9]{3}){1,2})(?![\w-])( \((?:[^()]|\([^()]*\))*\))?/.exec(
          line.slice(offset),
        );
      if (!match) break;
      const [, id, title] = match;
      const item = targets.get(id!);
      text += item
        ? `[${id}${title ?? ` (${item.name})`}](${item.href}){ data-preview }`
        : match[0];
      offset += match[0].length;
      const separator = /^(?:, and | and |, )(?=[A-Z]{3}-[A-Z0-9]{3}\b)/.exec(
        line.slice(offset),
      );
      if (!separator) break;
      text += separator[0];
      offset += separator[0].length;
    }
    return { rank, id: first, text: text + line.slice(offset) };
  });
  return entries
    .sort((a, b) => a.rank - b.rank || a.id.localeCompare(b.id))
    .map((entry) => entry.text);
}

function changelog(
  yaml: string,
  version: string,
  rules: RulesDocument,
  config: ToolConfig,
  directory: string,
): string {
  const source = Bun.YAML.parse(yaml) as Record<string, unknown> | null;
  const entries = source?.["fedramp-consolidated-rules"];
  if (!Array.isArray(entries))
    throw new Error("CHANGELOG.yml requires a fedramp-consolidated-rules list");
  const sections: string[] = [];
  for (const entry of entries) {
    if (typeof entry?.version !== "string")
      throw new Error("CHANGELOG.yml entry requires a version");
    if (entry.version !== version) continue;
    for (const [name, lines] of Object.entries(entry)) {
      if (["version", "last_updated", "release", "tooling"].includes(name))
        continue;
      if (
        !Array.isArray(lines) ||
        !lines.every((line) => typeof line === "string")
      )
        throw new Error(`Invalid CHANGELOG.yml section ${name} in ${version}`);
      const items =
        name === "rules"
          ? changelogRules(lines, rules, config, directory)
          : lines;
      sections.push(
        `### ${name[0]!.toUpperCase()}${name.slice(1)}\n\n${items.map((line) => `- ${line}`).join("\n")}`,
      );
    }
    return sections.join("\n\n");
  }
  return "No changelog entry is available for this version.";
}

function releaseNavigation(toml: string, version: string): string {
  const entry =
    /^(\s*\{[ \t]*"Latest Rules )\([^"\r\n]*\)("[ \t]*=[ \t]*"sources\/rules\.md")/m;
  if (!entry.test(toml))
    throw new Error("Missing Latest Rules navigation entry in Zensical config");
  return toml.replace(entry, `$1(${version})$2`);
}

export async function buildSources(config: ToolConfig) {
  const rulesPath = resolveToolPath(config.paths.rulesFile);
  const raw = await readFile(rulesPath, "utf8");
  const rules: RulesDocument = JSON.parse(raw);
  const info = rules.info;
  const safeComponent = /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/;
  if (
    typeof info?.meta?.baseline !== "string" ||
    !safeComponent.test(info.meta.baseline) ||
    typeof info.version !== "string" ||
    !safeComponent.test(info.version) ||
    !info.last_updated
  ) {
    throw new Error("Rules info requires filename-safe baseline and version strings and a last_updated date");
  }
  const releaseName = `${info.meta.baseline}.v${info.version}`;
  const yaml = await readFile(
    path.join(path.dirname(rulesPath), "CHANGELOG.yml"),
    "utf8",
  );
  const files = new Map<string, string>();
  const page = "sources/rules.md";
  const configPath = resolveToolPath(config.paths.zensicalConfig);
  const navigation = releaseNavigation(
    await readFile(configPath, "utf8"),
    releaseName,
  );
  const { site_url } = parseToml(navigation).project as { site_url: string };
  const directory = new URL(`${latestDirectory}/`, site_url);
  const schema = "fedramp-consolidated-rules.schema.json";
  const schemaPath = `sources/${releaseName}/${schema}`;
  files.set(schemaPath, await readFile(path.join(path.dirname(rulesPath), "schemas", schema), "utf8"));
  const filenames: string[] = [];
  function publish(downloads: ReturnType<typeof ruleDownloads>) {
    for (const [format, file] of Object.entries(downloads)) {
      filenames.push(file.filename);
      files.set(`${latestDirectory}/${file.filename}`, file.contents);
      const stem = downloads.formatted.filename.slice(0, -".json".length);
      const suffix = format === "minified" ? "-min" : "";
      files.set(`sources/${releaseName}/${stem}-${releaseName}${suffix}.json`, file.contents);
    }
  }
  const complete = ruleDownloads("consolidated-rules", rules, raw);
  publish(complete);
  const profiles = new Map<string, ProviderDownload>();
  const exportedDefinitions = exportProfile(rulesPath, "definitions");
  const definitions = ruleDownloads("definitions", exportedDefinitions.data, exportedDefinitions.formatted);
  publish(definitions);
  for (const type of ["20x", "rev5"] as const) {
    for (const key of publishedProviderClasses[type]) {
      const { data, formatted } = exportProfile(rulesPath, type, key.toUpperCase());
      const profile = providerDownload(type, key, data, formatted);
      publish(profile.downloads);
      profiles.set(`${type}/${key}`, profile);
    }
  }
  const manifest = {
    release: releaseName,
    baseline: info.meta.baseline,
    version: info.version,
    last_updated: info.last_updated,
    schema_url: new URL(schemaPath, site_url).href,
    definitions: manifestDownloads(definitions, directory),
    consolidated: manifestDownloads(complete, directory),
    profiles: Object.fromEntries([...profiles.values()].map(({ type, className, downloads }) => [
      `${type}-${className}`.toLowerCase(), manifestDownloads(downloads, directory),
    ])),
  };
  const index = [
    "---",
    `description: "Download FedRAMP Consolidated Rules for 2026 (${releaseName}) in JSON, including provider profiles, definitions, the schema, and release notes."`,
    "picto:",
    "  source: machine",
    "---",
    "",
    pictographSpan(config, page),
    "",
    `# Latest Consolidated Rules for 2026 (${releaseName})`,
    "",
    `**${releaseName}** was released on **${info.last_updated}**.`,
    "",
    "Providers should update to this release at their earliest convenience and note the version of the rules they are following in their Security Decision Record.",
    "",
    "[Changes in this release](#changes-in-this-release) are listed below.",
    "",
    "## Complete Rules and Definitions",
    "",
    "| Dataset | Formatted | Minified |",
    "| --- | --- | --- |",
    `| Complete Consolidated Rules | ${downloadCells(complete, page)} |`,
    `| Definitions Only | ${downloadCells(definitions, page)} |`,
    "",
    `Validate the consolidated rules with the [JSON schema for ${releaseName}](${path.posix.relative(path.posix.dirname(page), schemaPath)}).`,
    "",
    "## Provider Rules by Certification Type and Class",
    "",
    "These JSON files contain machine-generated FedRAMP Rules and Practices for cloud service providers based on certification type and class. Definitions are available separately above.",
    "",
    providerTable([...profiles.values()], page),
    "",
    "## Changes in This Release",
    "",
    changelog(yaml, releaseName, rules, config, path.posix.dirname(page)),
    "",
  ];
  files.set(page, index.join("\n"));
  const renderDirectory = Handlebars.compile(
    await readFile(resolveToolPath(config.paths.downloadIndexTemplate), "utf8"),
  );
  files.set(`${latestDirectory}/index.html`, renderDirectory({ ...manifest, files: filenames }));
  files.set(`${latestDirectory}/manifest.json`, JSON.stringify(manifest, null, 2) + "\n");

  const output = resolveToolPath(config.paths.src);
  const manual = resolveToolPath(config.paths.content);
  for (const name of files.keys()) {
    if (existsSync(path.join(manual, name)))
      throw new Error(
        `Generated download collides with manual content: ${name}`,
      );
  }
  for (const [name, contents] of files)
    await writeIfChanged(path.join(output, name), contents);
  for (const name of await readdir(path.join(output, latestDirectory))) {
    if (
      !files.has(`${latestDirectory}/${name}`) &&
      ownedDownload.test(name) &&
      !existsSync(path.join(manual, latestDirectory, name))
    )
      await unlink(path.join(output, latestDirectory, name));
  }
  // Remove obsolete versioned provider downloads on incremental builds too.
  for (const entry of await readdir(path.join(output, "sources"), { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name === "latest") continue;
    const directory = path.join("sources", entry.name);
    for (const filename of await readdir(path.join(output, directory))) {
      const stem = /^fedramp-providers-(?:20x|rev5)-class-[a-d]-rules/.exec(filename)?.[0];
      if (!stem) continue;
      const suffix = ["", "-min"].find((s) => filename === `${stem}-${entry.name}${s}.json`);
      if (suffix === undefined) continue;
      const latest = `${latestDirectory}/${stem}${suffix}.json`;
      if (!files.has(latest) && !existsSync(path.join(manual, directory, filename)))
        await unlink(path.join(output, directory, filename));
    }
  }
  await writeIfChanged(configPath, navigation);
  return profiles;
}

if (import.meta.main) await buildSources(await loadToolConfig());
