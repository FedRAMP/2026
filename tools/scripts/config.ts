import { existsSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import defaultConfig from "../config.json";

export type RuleType = "20x" | "rev5";
export type RuleTypeSelection = RuleType | "all";
export type GeneratedEmptyBehavior = "write" | "skip";
export type AllRulesPosition = "first" | "last";
export type RuleDocumentSelection = string[] | "ALL";
export type KsiThemeSelection = string[] | "ALL";
export type ControlFamilySelection = string[] | "ALL";
export type RuleDocumentGrouping = "section" | "document";
export type RuleDocumentOutputMode = "single" | "documents";
export type KsiDocumentOutputMode = "single" | "themes";
export type ControlDocumentOutputMode = "single" | "families";
export type RuleDocumentLinkTargetScope = "default" | "sameMappingOnly";
export type GeneratedDocumentSource = "machine" | "person";

export interface PictographsConfig {
  source: Record<GeneratedDocumentSource, string>;
  tooltips: Record<GeneratedDocumentSource, string>;
}

export interface ToolPathsConfig {
  src: string;
  content: string;
  html: string;
  rulesFile: string;
  oscalCatalogFile: string;
  template: string;
  downloadIndexTemplate: string;
  partials: string;
  zensicalConfig: string;
}

export interface DefinitionsMappingConfig {
  introduction?: string;
  enabled: boolean;
  title?: string;
  output: string;
  template?: string;
}

export interface DefinitionDocumentSourceConfig {
  collection: "FRD";
  types?: RuleTypeSelection[];
  includeAll?: boolean;
  allPosition?: AllRulesPosition;
}

export interface DefinitionDocumentMappingConfig {
  introduction?: string;
  id: string;
  title?: string;
  output: string;
  template?: string;
  emptyBehavior?: GeneratedEmptyBehavior;
  includeEffectiveDates?: boolean;
  source: DefinitionDocumentSourceConfig;
}

export interface RuleDocumentSourceConfig {
  providerProfile?: RuleType;
  collection: "FRR";
  document?: string;
  documents?: RuleDocumentSelection;
  ignoreDocuments?: string[];
  types: RuleTypeSelection[];
  classes?: string[];
  affects?: string[];
  sections?: string[];
  includeAll?: boolean;
  allPosition?: AllRulesPosition;
  groupBy?: RuleDocumentGrouping;
}

export interface RelatedRulesGroupConfig {
  title: string;
  sourceRuleIds: string[];
}

export interface RuleDocumentMappingConfig {
  introduction?: string;
  id: string;
  title?: string;
  output: string;
  outputMode?: RuleDocumentOutputMode;
  template?: string;
  definitionsHref?: string;
  rulesHref?: string;
  linkTargetScope?: RuleDocumentLinkTargetScope;
  relatedRulesOutput?: string;
  relatedRulesTitle?: string;
  relatedRulesGroups?: RelatedRulesGroupConfig[];
  relatedRulesUngroupedTitle?: string;
  emptyBehavior?: GeneratedEmptyBehavior;
  includeEffectiveDates?: boolean;
  source: RuleDocumentSourceConfig;
}

export interface FrrCollectionDocumentMappingConfig {
  introduction?: string;
  id: string;
  title: string;
  output: string;
  template?: string;
  definitionsHref?: string;
  rulesHref?: string;
  linkTargetScope?: RuleDocumentLinkTargetScope;
  emptyBehavior?: GeneratedEmptyBehavior;
  source: RuleDocumentSourceConfig;
}

export interface KsiDocumentSourceConfig {
  providerProfile?: RuleType;
  collection: "KSI";
  theme?: string;
  themes?: KsiThemeSelection;
  classes?: string[];
}

export interface KsiDocumentMappingConfig {
  introduction?: string;
  id: string;
  title?: string;
  output: string;
  outputMode?: KsiDocumentOutputMode;
  template?: string;
  definitionsHref?: string;
  relatedIndicatorsFromRuleDocumentMappingId?: string;
  emptyBehavior?: GeneratedEmptyBehavior;
  source: KsiDocumentSourceConfig;
}

export interface ControlDocumentSourceConfig {
  collection: "CTL";
  families: ControlFamilySelection;
}

export interface ControlDocumentMappingConfig {
  introduction?: string;
  id: string;
  title?: string;
  output: string;
  outputMode?: ControlDocumentOutputMode;
  template?: string;
  emptyBehavior?: GeneratedEmptyBehavior;
  source: ControlDocumentSourceConfig;
}

export interface FullControlReferenceDocumentSourceConfig {
  providerProfile?: RuleType;
  collection: "OSCAL";
  classes?: string[];
  families: ControlFamilySelection;
}

export interface FullControlReferenceDocumentMappingConfig {
  introduction?: string;
  id: string;
  title: string;
  output: string;
  indexTemplate?: string;
  familyTemplate?: string;
  source: FullControlReferenceDocumentSourceConfig;
}

export interface DeadlineDocumentSourceConfig {
  collection: "FRR";
  documents?: RuleDocumentSelection;
  ignoreDocuments?: string[];
  types: RuleTypeSelection[];
  affects?: string[];
}

export interface DeadlineDocumentMappingConfig {
  introduction?: string;
  id: string;
  title?: string;
  output: string;
  template?: string;
  source: DeadlineDocumentSourceConfig;
}

export interface TaggedDocumentSummarySourceConfig {
  collection: "FRR";
  document?: string;
  documents?: RuleDocumentSelection;
  ignoreDocuments?: string[];
  types: RuleTypeSelection[];
  affects?: string[];
  sections?: string[];
  tag?: string;
  tags?: string[];
  includeAll?: boolean;
  allPosition?: AllRulesPosition;
}

export interface TaggedDocumentSummaryMappingConfig {
  introduction?: string;
  id: string;
  title: string;
  output: string;
  template?: string;
  emptyBehavior?: GeneratedEmptyBehavior;
  source: TaggedDocumentSummarySourceConfig;
}

export interface ReferenceIndexDocumentSourceConfig {
  providerProfile?: RuleType;
  collection: "FRR";
  documents?: RuleDocumentSelection;
  ignoreDocuments?: string[];
  types?: RuleTypeSelection[];
  classes?: string[];
  affects?: string[];
  sections?: string[];
  includeAll?: boolean;
  allPosition?: AllRulesPosition;
}

export interface ReferenceIndexDocumentMappingConfig {
  id: string;
  title: string;
  description: string;
  purpose: string;
  introduction?: string;
  output: string;
  template?: string;
  ruleDocumentMappingId?: string;
  ruleDocumentMappingIds?: string[];
  emptyBehavior?: GeneratedEmptyBehavior;
  source: ReferenceIndexDocumentSourceConfig;
}

export interface TrigramDocumentMappingConfig {
  id: string;
  introduction?: string;
  title: string;
  description: string;
  output: string;
  template?: string;
  definitionDocumentMappingId: string;
  ruleDocumentMappingId: string;
  ksiDocumentMappingId: string;
  collections: Array<{
    trigram: string;
    name: string;
    mappingId?: string;
    page?: string;
  }>;
}

export interface GeneratedSearchConfig {
  includedNavigationSections: string[][];
}

export interface GeneratedConfig {
  search?: GeneratedSearchConfig;
  manifest: string;
  trigramDocuments?: TrigramDocumentMappingConfig[];
  definitions?: DefinitionsMappingConfig;
  definitionDocuments?: DefinitionDocumentMappingConfig[];
  ksiDocuments?: KsiDocumentMappingConfig[];
  controlDocuments?: ControlDocumentMappingConfig[];
  fullControlReferenceDocuments?: FullControlReferenceDocumentMappingConfig[];
  deadlineDocuments?: DeadlineDocumentMappingConfig[];
  taggedDocumentSummaries?: TaggedDocumentSummaryMappingConfig[];
  referenceIndexDocuments?: ReferenceIndexDocumentMappingConfig[];
  frrCollectionDocuments?: FrrCollectionDocumentMappingConfig[];
  ruleDocuments: RuleDocumentMappingConfig[];
}

export interface DevConfig {
  watchDebounceMs?: number;
}

export interface ToolConfig {
  paths: ToolPathsConfig;
  pictographs: PictographsConfig;
  generated: GeneratedConfig;
  dev?: DevConfig;
}

export const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
export const TOOLS_DIR = path.resolve(SCRIPT_DIR, "..");
export const REPO_ROOT = path.resolve(TOOLS_DIR, "..");
export const CONFIG_FILE = path.join(TOOLS_DIR, "config.json");
export const DEFAULT_CONFIG = defaultConfig as ToolConfig;

export async function loadToolConfig(): Promise<ToolConfig> {
  const source = await readFile(CONFIG_FILE, "utf8");
  return JSON.parse(source) as ToolConfig;
}

export function resolveToolPath(configPath: string): string {
  return path.resolve(TOOLS_DIR, configPath);
}

export function relativeToTools(absolutePath: string): string {
  return path.relative(TOOLS_DIR, absolutePath);
}

// Check the actual build and preview runtimes against the installer inputs.
// A virtual environment can outlive a change to the project's Python pin.
export function zensicalBinary(): string {
  const versions = readFileSync(resolveToolPath(".tool-versions"), "utf8");
  const requirements = readFileSync(resolveToolPath("requirements.in"), "utf8");
  const bin = resolveToolPath(".venv/bin");
  function installed(name: string) {
    const binary = path.join(bin, name);
    if (!existsSync(binary)) return "missing";
    const result = Bun.spawnSync([binary, "--version"]);
    if (result.exitCode !== 0) return "unable to read version";
    return result.stdout
      .toString()
      .trim()
      .replace(/^Python /, "");
  }
  for (const [tool, expected, actual] of [
    ["Bun", /^bun\s+(\S+)/m.exec(versions)?.[1], Bun.version],
    ["Python", /^python\s+(\S+)/m.exec(versions)?.[1], installed("python")],
    [
      "Zensical",
      /^zensical==([^\s]+)/m.exec(requirements)?.[1],
      installed("zensical"),
    ],
  ] as const) {
    if (!expected) throw new Error(`Missing version pin for ${tool}.`);
    if (expected !== actual)
      throw new Error(
        `Expected ${tool} ${expected}, found ${actual}. ` +
          (process.env.GITHUB_ACTIONS
            ? "Check the shared workflow versions against tools/.tool-versions and tools/requirements.in."
            : "Follow README.md#build-locally to refresh the toolchain."),
      );
    if (import.meta.main) console.log(`${tool} ${actual}`);
  }
  return path.join(bin, "zensical");
}

// CI runs this module directly before installing dependencies or syncing rules.
if (import.meta.main) zensicalBinary();

export function toPosixPath(filePath: string): string {
  return filePath.split(path.sep).join("/");
}

export function assertPathInside(
  parentDirectory: string,
  targetPath: string,
  label: string,
): void {
  const relativePath = path.relative(parentDirectory, targetPath);
  if (
    relativePath === "" ||
    (!relativePath.startsWith("..") && !path.isAbsolute(relativePath))
  ) {
    return;
  }

  throw new Error(
    `${label} must stay inside ${parentDirectory}: ${targetPath}`,
  );
}
