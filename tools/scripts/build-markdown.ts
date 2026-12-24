import { providerDownload, providerTable, type ProviderDownload } from "./rule-downloads";
import { exportProfile, publishedProviderClasses } from "./profile-export";
import { writeIfChanged } from "./write-if-changed";
import {
  CLASS_CONTENT_FIELDS,
  resolveClassContent,
  applicableClasses,
} from "./class-content";
import { access, mkdir, readFile, readdir, rm } from "node:fs/promises";
import { readFileSync } from "node:fs";
import path from "node:path";
import Handlebars from "handlebars";
import { parse as parseToml } from "smol-toml";
import { searchableNavigationPages } from "./search-exclusions";
import {
  DEFAULT_CONFIG,
  assertPathInside,
  loadToolConfig,
  resolveToolPath,
  toPosixPath,
  type DefinitionDocumentMappingConfig,
  type DeadlineDocumentMappingConfig,
  type ControlDocumentMappingConfig,
  type ControlDocumentOutputMode,
  type FrrCollectionDocumentMappingConfig,
  type FullControlReferenceDocumentMappingConfig,
  type GeneratedDocumentSource,
  type KsiDocumentOutputMode,
  type KsiDocumentMappingConfig,
  type ReferenceIndexDocumentMappingConfig,
  type RuleDocumentLinkTargetScope,
  type RuleDocumentMappingConfig,
  type RuleType,
  type RuleTypeSelection,
  type TaggedDocumentSummaryMappingConfig,
  type ToolConfig,
} from "./config";
import {
  normalizeOscalControlId,
  parseOscalCatalog,
  type OscalCatalog,
  type OscalCatalogMetadata,
  type OscalControl,
} from "./oscal-catalog";
import { affectedPartyZensicalTags, mergeGeneratedZensicalTags } from "./zensical-tags";

export const RULES_FILE = resolveToolPath(DEFAULT_CONFIG.paths.rulesFile);
export const OUTPUT_DIR = resolveToolPath(DEFAULT_CONFIG.paths.src);

type Version = RuleType;
type SharedApplicabilityBucket = "all";
type DataBucket = Version | SharedApplicabilityBucket;
const ALL_VERSIONS: Version[] = ["20x", "rev5"];

export interface RulesDocument {
  info?: {
    title?: string;
    description?: string;
    version?: string;
    meta?: { baseline?: string; profiles?: Partial<Record<RuleType, string[]>> };
    last_updated?: string;
    default_artifacts?: Record<string, string[]>;
  };
  FRD: DefinitionsSource;
  FRR: Record<string, RequirementDocumentSource>;
  KSI: Record<string, KsiThemeSource>;
  CTL: Record<string, Record<string, ControlEntrySource>>;
}

type EffectiveDateScalarSource = number | string;

interface EffectiveGraceDateSource {
  default?: EffectiveDateScalarSource;
  until_next_assessment?: boolean;
}

interface EffectiveDatesSource {
  obtain?: EffectiveDateScalarSource;
  maintain?: EffectiveDateScalarSource;
  optional_adoption?: EffectiveDateScalarSource;
  grace?: EffectiveGraceDateSource;
}

interface EffectiveEntrySource {
  is?: string;
  current_status?: string;
  date?: EffectiveDatesSource;
  class?: Record<
    string,
    {
      applies_in_full?: boolean;
      applies?: string[];
    }
  >;
  comments?: string[];
  signup_url?: string;
  warnings?: string[];
}

interface SubsetApplicabilitySource {
  types?: string[];
  paths?: string[];
  classes?: string[];
  affects?: string[];
}

interface SubsetSource {
  name?: string;
  description?: string;
  applicability?: SubsetApplicabilitySource;
}

interface FlowStepSource {
  from?: string;
  to?: string;
  description?: string;
}

interface FlowSource {
  activity?: string;
  description?: string;
  steps?: FlowStepSource[];
  nodes?: Record<string, FlowNodeType>;
}

type FlowNodeType = "decision" | "end" | "process" | "start";

interface CertificationInfoSource {
  effective?: EffectiveEntrySource;
  subsets?: Record<string, SubsetSource>;
  flows?: FlowSource[];
}

interface InfoSource {
  name: string;
  short_name?: string;
  web_name: string;
  purpose?: string;
  status?: string;
  tag?: string;
  effective?: EffectiveEntrySource;
  subsets?: Record<string, SubsetSource>;
  flows?: FlowSource[];
  "20x"?: CertificationInfoSource;
  rev5?: CertificationInfoSource;
}

interface ChangeLogSource {
  date?: string;
  comment?: string;
  issue?: string;
  prev?: string;
}

interface ExampleSource {
  id?: string;
  key_tests?: string[];
  examples?: string[];
}

interface LegacyPainTimeframeSource {
  pain?: number | string;
  max_days_irv_lev?: number | string;
  max_days_nirv_lev?: number | string;
  max_days_nlev?: number | string;
}

interface PainTimeframeEntrySource {
  timeframe_type?: string;
  timeframe_num?: number | string;
  description?: string;
}

type PainTimeframesSource =
  | LegacyPainTimeframeSource[]
  | Record<string, Record<string, PainTimeframeEntrySource>>;

interface VariantSource {
  applicable?: boolean;
  force?: string;
  schema?: RequirementSchemaSource;
  artifacts?: Record<string, string[]>;
  timeframe_num_min?: number | string;
  timeframe_num_max?: number | string;
  statement?: string;
  following_information?: string[];
  following_information_bullets?: string[];
  rev5_controls_list?: Rev5ControlsListSource;
  effective_date?: EffectiveDatesSource;
  timeframe_type?: string;
  timeframe_num?: number | string;
  pain_timeframes?: PainTimeframesSource;
  note?: string;
  notes?: string[];
}

interface NotificationSource {
  optional?: boolean;
  note?: string;
  party: string;
  method: "email" | "form" | "update" | "varies" | "web";
  target: string;
  name: string;
  url?: string;
}

interface RequirementSchemaSource {
  name?: string;
  url?: string;
}

interface RequirementEntrySource {
  name?: string;
  force?: string;
  artifacts?: Record<string, string[]>;
  pain_timeframes?: PainTimeframesSource;
  timeframe_num_min?: number | string;
  timeframe_num_max?: number | string;
  statement?: string;
  following_information?: string[];
  following_information_bullets?: string[];
  rev5_controls_list?: Rev5ControlsListSource;
  varies_by_class?: Record<string, VariantSource>;
  varies_by_level?: Record<string, VariantSource>;
  effective_date?: EffectiveDatesSource;
  timeframe_type?: string;
  timeframe_num?: number | string;
  note?: string;
  notes?: string[];
  danger?: string;
  notification?: NotificationSource[];
  schema?: RequirementSchemaSource;
  corrective_actions?: string[];
  affects?: string[];
  controls?: string[];
  reference?: string;
  reference_url?: string;
  reference_url_web_name?: string;
  terms?: string[];
  examples?: ExampleSource[];
  updated?: ChangeLogSource[];
  fka?: string;
  related?: string[];
}

interface DefinitionsSource {
  info: InfoSource;
  data: Partial<Record<DataBucket, Record<string, DefinitionEntrySource>>>;
}

interface DefinitionEntrySource {
  term: string;
  definition?: string;
  note?: string;
  notes?: string[];
  tag?: string;
  reference?: string;
  reference_url?: string;
  referenceurl?: string;
  alts?: string[];
  do_not_link?: boolean;
  updated?: ChangeLogSource[];
  fka?: string;
}

interface RequirementDocumentSource {
  info: InfoSource;
  data: Partial<
    Record<DataBucket, Record<string, Record<string, RequirementEntrySource>>>
  >;
}

interface KsiThemeSource {
  id?: string;
  name: string;
  web_name: string;
  short_name?: string;
  status?: string;
  theme?: string;
  indicators: Record<string, RequirementEntrySource>;
}

interface ControlParameterSource {
  parameterId: string;
  value: string;
}

interface ControlClassDataSource {
  force?: string;
  guidance?: string[];
  parameters?: ControlParameterSource[];
}

interface ControlEntrySource extends ControlClassDataSource {
  assess_yearly_by_class?: Record<string, boolean>;
  updated?: ChangeLogSource[];
  varies_by_class?: Record<string, ControlClassDataSource>;
}

type Rev5ControlsListSource = Record<string, string[]>;

interface EffectiveEntryViewModel {
  audienceLabel: string;
  statusLabel: string;
  currentStatus?: string;
  dateLines: Array<{ label: string; value: string }>;
  classLines: Array<{ label: string; value: string }>;
  comments: string[];
  signupUrl?: string;
  warnings: string[];
}

interface PainTimeframeColumnViewModel {
  label: string;
  tooltip?: string;
}

interface PainTimeframeRowViewModel {
  pain: string;
  cells: string[];
}

interface VariantViewModel {
  schema?: RequirementSchemaViewModel;
  force?: string;
  artifacts: Array<{ label: string; items: string[] }>;
  title: string;
  statementParagraphs: string[];
  numberedItems: string[];
  bulletItems: string[];
  rev5ControlFamilies: Rev5ControlFamilyViewModel[];
  effectiveDateLines: Array<{ label: string; value: string }>;
  timeframe?: string;
  painTimeframeColumns: PainTimeframeColumnViewModel[];
  painTimeframeRows: PainTimeframeRowViewModel[];
  noteParagraphs: string[];
  notes: string[];
}

interface ExampleViewModel {
  title: string;
  keyTests: string[];
  examples: string[];
}

interface TermLinkViewModel {
  label: string;
  href: string;
}

interface NotificationViewModel {
  optional: boolean;
  note?: string;
  party: string;
  methodLabel: string;
  name: string;
  linkLabel: string;
  href?: string;
  targetDetail?: string;
}

interface RequirementSchemaViewModel {
  name: string;
  url: string;
}

interface RequirementViewModel {
  applicableClasses?: string[];
  painTimeframeColumns: PainTimeframeColumnViewModel[];
  painTimeframeRows: PainTimeframeRowViewModel[];
  force?: string;
  artifacts: Array<{ label: string; items: string[] }>;
  ksiRequired?: boolean;
  hideForceMetadata?: boolean;
  applicabilityNotes?: string[];
  classForces?: Array<{ className: string; force: string }>;
  id: string;
  anchorId: string;
  title: string;
  formerId?: string;
  changelog: ReturnType<typeof toChangeLog>;
  statementParagraphs: string[];
  variantSections: VariantViewModel[];
  effectiveDateLines: Array<{ label: string; value: string }>;
  timeframe?: string;
  numberedItems: string[];
  bulletItems: string[];
  rev5ControlFamilies: Rev5ControlFamilyViewModel[];
  noteParagraphs: string[];
  notes: string[];
  dangerParagraphs: string[];
  notifications: NotificationViewModel[];
  schema?: RequirementSchemaViewModel;
  correctiveActions: string[];
  affects: string[];
  controlLinks: Array<{ label: string; url: string }>;
  reference?: { label: string; url: string };
  examples: ExampleViewModel[];
  terms: TermLinkViewModel[];
}

interface DefinitionViewModel {
  id: string;
  anchorId: string;
  term: string;
  formerId?: string;
  changelog: ReturnType<typeof toChangeLog>;
  definitionParagraphs: string[];
  noteParagraphs: string[];
  notes: string[];
  reference?: { label: string; url: string };
  relatedTermsGroup?: TermLinkViewModel;
  alternateTerms: string[];
}

interface ImportantRelatedTermViewModel {
  tag: string;
  anchorId: string;
  terms: TermLinkViewModel[];
}

interface ApplicabilityGroupViewModel {
  key: "types" | "paths" | "classes" | "affects";
  label: string;
  values: string[];
}

interface SectionViewModel {
  title: string;
  anchorId: string;
  anchorAttribute: string;
  isSubsetSection: boolean;
  descriptionParagraphs: string[];
  applicabilityGroups: ApplicabilityGroupViewModel[];
  requirements: RequirementViewModel[];
}

interface TableOfContentsEntryViewModel {
  title: string;
  href: string;
}

interface DeadlineRowViewModel {
  dates: Record<
    "optionalAdoption" | "obtain" | "maintain" | "graceEnds",
    { date?: string; label: string }
  >;
  shortName: string;
  displayName: string;
  href: string;
  optionalAdoption: string;
  obtain: string;
  maintain: string;
  graceEnds: string;
}

interface DeadlineTableViewModel {
  title: string;
  rows: DeadlineRowViewModel[];
}

interface ReferenceIndexRowViewModel {
  acronym: string;
  name: string;
  href: string;
  links: Array<{ label: string; href: string }>;
  multipleLinks: boolean;
  status: string;
  counts: string;
  updated: string;
}

interface TaggedDocumentSummaryRowViewModel {
  label: string;
  href: string;
  summary: string;
  applicableRuleCount: number;
}

interface TaggedDocumentSummaryStatsViewModel {
  rulesetCount: number;
  ruleCount: number;
}

interface FlowStepViewModel {
  line: string;
}

interface FlowViewModel {
  title: string;
  descriptionParagraphs: string[];
  steps: FlowStepViewModel[];
  mermaidLines: string[];
}

type DoNotLinkTermIndex = ReadonlySet<string>;

interface RuleIndexEntry {
  id: string;
  name: string;
  anchorId: string;
  documentKey: string;
  bucketName: DataBucket;
  subsetKey: string;
  requirement: RequirementEntrySource;
}

interface MissingRelatedRule {
  id: string;
  sourceRuleIds: string[];
}

type RuleIndex = ReadonlyMap<string, RuleIndexEntry>;
type FrrRuleSourceMappingConfig =
  RuleDocumentMappingConfig | FrrCollectionDocumentMappingConfig;
type FrrDocumentSelectionMappingConfig = {
  id: string;
  source: {
    document?: string;
    documents?: string[] | "ALL";
    ignoreDocuments?: string[];
  };
};

interface RulePageCandidate {
  mappingId: string;
  relativePath: string;
  types: Version[];
  affects: string[];
  linkTargetScope: RuleDocumentLinkTargetScope;
}

type RulePageIndex = ReadonlyMap<string, RulePageCandidate[]>;

interface KsiIndexEntry {
  id: string;
  name: string;
  anchorId: string;
  themeKey: string;
  theme: KsiThemeSource;
  indicator: RequirementEntrySource;
}

type KsiIndex = ReadonlyMap<string, KsiIndexEntry>;

interface KsiPageCandidate {
  mappingId: string;
  relativePath: string;
}

type KsiPageIndex = ReadonlyMap<string, KsiPageCandidate[]>;

interface ControlParameterViewModel {
  id: string;
  label: string;
  value: string;
}

interface ControlGuidanceViewModel {
  guidance: string[];
  parameters: ControlParameterViewModel[];
  isEmpty: boolean;
}

interface ControlClassVariantViewModel extends ControlGuidanceViewModel {
  title: string;
}

interface ControlViewModel {
  annualAssessmentClasses: string[];
  changelog: ReturnType<typeof toChangeLog>;
  id: string;
  officialId: string;
  displayId: string;
  title: string;
  anchorId: string;
  statementLines: string[];
  baselineClasses: string[];
  externalUrl: string;
  commonGuidance?: ControlGuidanceViewModel;
  classVariants: ControlClassVariantViewModel[];
  hasFedrampContent: boolean;
}

interface ControlFamilyViewModel {
  id: string;
  title: string;
  anchorId: string;
  href?: string;
  controlCount: number;
  controls: ControlViewModel[];
}

interface ControlCatalogMetadataViewModel {
  title: string;
  version: string;
  oscalVersion: string;
  lastModified: string;
}

interface Rev5ControlViewModel {
  id: string;
  title: string;
  href: string;
}

interface Rev5ControlFamilyViewModel {
  id: string;
  title: string;
  controls: Rev5ControlViewModel[];
}

interface RuleLinkContext {
  currentMapping: FrrRuleSourceMappingConfig;
  currentRelativePath: string;
  ruleIndex: RuleIndex;
  rulePageIndex: RulePageIndex;
  ksiIndex: KsiIndex;
  ksiPageIndex: KsiPageIndex;
  oscalCatalog: OscalCatalog;
  controlReferenceIndex: ControlReferenceIndex;
}

interface ControlReferenceTarget {
  relativePath: string;
  anchorId: string;
  displayId: string;
}

type ControlReferenceIndex = ReadonlyMap<string, ControlReferenceTarget>;

interface ControlLinkContext {
  currentRelativePath: string;
  controlReferenceIndex: ControlReferenceIndex;
}

interface TrigramRowViewModel {
  trigram: string;
  name: string;
  type: "Collection" | "Ruleset" | "Ruleset subset" | "KSI theme";
  href?: string;
}

interface KsiGroupViewModel {
  title: string;
  sections: SectionViewModel[];
}

interface DocumentViewModel {
  controlReferenceClasses: string[];
  ksiGroups: KsiGroupViewModel[];
  searchExclude?: boolean;
  introduction?: string;
  title: string;
  description?: string;
  yamlDescription?: string;
  purpose?: string;
  pictoSource?: GeneratedDocumentSource;
  pictoSpan?: string;
  tags: string[];
  purposeParagraphs: string[];
  tableOfContents: TableOfContentsEntryViewModel[];
  effectiveEntries: EffectiveEntryViewModel[];
  flows: FlowViewModel[];
  isDefinitionDocument: boolean;
  isRequirementsDocument: boolean;
  isKsiDocument: boolean;
  isControlDocument: boolean;
  isControlFamilyDocument: boolean;
  isFullControlReferenceIndex: boolean;
  isFullControlReferenceFamily: boolean;
  isDeadlineDocument: boolean;
  definitions: DefinitionViewModel[];
  importantRelatedTerms: ImportantRelatedTermViewModel[];
  sections: SectionViewModel[];
  themeParagraphs: string[];
  indicators: RequirementViewModel[];
  controlCatalog?: ControlCatalogMetadataViewModel;
  controlFamilies: ControlFamilyViewModel[];
  controlCount: number;
  deadlineTables: DeadlineTableViewModel[];
  providerRulesDownload?: { label: string; definitionsHref: string; table: string };
  referenceIndexRows: ReferenceIndexRowViewModel[];
  trigramRows: TrigramRowViewModel[];
  taggedDocumentSummaryRows: TaggedDocumentSummaryRowViewModel[];
  taggedDocumentSummaryStats?: TaggedDocumentSummaryStatsViewModel;
}

export interface BuildArtifact {
  relativePath: string;
  outputPath: string;
  templatePath: string;
  mappingId: string;
  sourceDocument?: string;
  title: string;
  documentType:
    | "FRD"
    | "FRR"
    | "KSI"
    | "CTL"
    | "CTL_REFERENCE"
    | "TRIGRAMS"
    | "DEADLINES"
    | "FRR_REFERENCE_INDEX"
    | "FRR_TAGGED_SUMMARY";
  context: DocumentViewModel;
}

export interface BuildSummary {
  artifactCount: number;
  artifacts: BuildArtifact[];
}

const MYCTRL_NIST_REV5_BASE_URL =
  "https://myctrl.tools/frameworks/nist-800-53-r5/";

function splitParagraphs(value?: string): string[] {
  if (!value) {
    return [];
  }

  return value
    .split(/\n\s*\n/g)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);
}

function displayOscalControlId(controlId: string): string {
  const normalized = normalizeOscalControlId(controlId);
  const match = normalized.match(/^([A-Z]{2})-(\d{2})(?:-(\d{2}))?$/);
  if (!match) {
    return normalized;
  }

  const [, family, control, enhancement] = match;
  return enhancement
    ? `${family}-${control} (${enhancement})`
    : `${family}-${control}`;
}

function controlAnchorId(controlId: string): string {
  return normalizeOscalControlId(controlId).toLowerCase();
}

function myctrlControlUrl(controlId: string): string {
  const pathSegments = normalizeOscalControlId(controlId)
    .toLowerCase()
    .split("-")
    .map((segment, index) =>
      index === 0 ? segment : String(Number.parseInt(segment, 10)),
    );
  return `${MYCTRL_NIST_REV5_BASE_URL}${pathSegments.join("-")}`;
}

function titleCase(value: string): string {
  return value
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\b\w/g, (character) => character.toUpperCase());
}

function humanizeVersion(version: Version): string {
  return version === "20x" ? "20x" : "Rev5";
}

function versionTags(versions: Version[]): string[] {
  return Array.from(new Set(versions)).map(humanizeVersion);
}

function humanizeVersions(versions: Version[]): string {
  return versions.map(humanizeVersion).join(" and ");
}

function isVersion(value: string): value is Version {
  return value === "20x" || value === "rev5";
}

function addUniqueVersion(versions: Version[], version: Version): void {
  if (!versions.includes(version)) {
    versions.push(version);
  }
}

function configuredVersions(
  types: readonly RuleTypeSelection[] | undefined,
): Version[] {
  const selectedTypes = types?.length ? types : ALL_VERSIONS;
  const versions: Version[] = [];

  for (const selectedType of selectedTypes) {
    if (selectedType === "all") {
      for (const version of ALL_VERSIONS) {
        addUniqueVersion(versions, version);
      }
      continue;
    }

    if (!isVersion(selectedType)) {
      throw new Error(
        `Unsupported generated document source type: ${selectedType}`,
      );
    }

    addUniqueVersion(versions, selectedType);
  }

  if (!versions.length) {
    throw new Error("Generated document source types must select a rule type.");
  }

  return versions;
}

function mappingVersions(mapping: FrrRuleSourceMappingConfig): Version[] {
  return configuredVersions(mapping.source.types);
}

function sourceVersions(mapping: {
  source: { types?: readonly RuleTypeSelection[] };
}): Version[] {
  return configuredVersions(mapping.source.types);
}

function deadlineDocumentTypes(
  mapping: DeadlineDocumentMappingConfig,
): Version[] {
  return configuredVersions(mapping.source.types);
}

function normalizeCertificationClass(value: string): string {
  return value.trim().toUpperCase();
}

function mappingClasses(mapping: {
  id: string;
  source: { classes?: readonly string[] };
}): string[] {
  const classes = mapping.source.classes;
  if (classes === undefined) {
    return [];
  }

  const normalizedClasses = classes
    .map(normalizeCertificationClass)
    .filter(Boolean);
  const uniqueClasses = Array.from(new Set(normalizedClasses));
  if (!uniqueClasses.length) {
    throw new Error(
      `Generated document mapping "${mapping.id}" must specify at least one source class when source.classes is present.`,
    );
  }

  return uniqueClasses;
}

function normalizeApplicabilityType(value: string): Version | undefined {
  const normalized = value.trim().toLowerCase();
  if (normalized === "20x") {
    return "20x";
  }

  if (normalized === "rev5") {
    return "rev5";
  }

  return undefined;
}

function uniqueApplicabilityValues(values: string[]): string[] {
  const seen = new Set<string>();
  const uniqueValues: string[] = [];

  for (const value of values.map((entry) => entry.trim()).filter(Boolean)) {
    const normalized = value.toLowerCase();
    if (seen.has(normalized)) {
      continue;
    }

    seen.add(normalized);
    uniqueValues.push(value);
  }

  return uniqueValues;
}

function subsetApplicabilityGroups(
  subset: SubsetSource | undefined,
  mapping: {
    id: string;
    source: {
      types?: readonly RuleTypeSelection[];
      classes?: readonly string[];
      affects?: readonly string[];
    };
  },
): ApplicabilityGroupViewModel[] {
  const applicability = subset?.applicability;
  if (!applicability) {
    return [];
  }

  const selectedVersions = sourceVersions(mapping);
  const selectedClasses = mappingClasses(mapping);
  const selectedAffectedParties = mapping.source.affects ?? [];
  const types = Array.from(
    new Set(
      (applicability.types ?? [])
        .map(normalizeApplicabilityType)
        .filter(
          (value): value is Version =>
            value !== undefined && selectedVersions.includes(value),
        ),
    ),
  ).map(humanizeVersion);
  const paths = uniqueApplicabilityValues(applicability.paths ?? []);
  const classes = Array.from(
    new Set(
      (applicability.classes ?? [])
        .map(normalizeCertificationClass)
        .filter(
          (value) =>
            value &&
            (!selectedClasses.length || selectedClasses.includes(value)),
        ),
    ),
  ).map((value) => `Class ${value}`);
  const affects = uniqueApplicabilityValues(applicability.affects ?? []).filter(
    (value) =>
      !selectedAffectedParties.length ||
      matchesAny(value, [...selectedAffectedParties]),
  );

  return [
    { key: "types", label: "Type", values: types },
    { key: "paths", label: "Path", values: paths },
    { key: "classes", label: "Class", values: classes },
    { key: "affects", label: "Audience", values: affects },
  ].filter((group) => group.values.length > 0) as ApplicabilityGroupViewModel[];
}

function mergeApplicabilityGroups(
  target: ApplicabilityGroupViewModel[],
  additions: ApplicabilityGroupViewModel[],
): void {
  for (const addition of additions) {
    const existing = target.find((group) => group.key === addition.key);
    if (!existing) {
      target.push({
        ...addition,
        values: [...addition.values],
      });
      continue;
    }

    existing.values = uniqueApplicabilityValues([
      ...existing.values,
      ...addition.values,
    ]);
  }
}

function effectiveRuleApplicability(
  subset: SubsetSource | undefined,
  requirement: RequirementEntrySource,
): SubsetApplicabilitySource {
  const result: SubsetApplicabilitySource = {};
  for (const key of ["types", "paths", "affects"] as const) {
    if (subset?.applicability?.[key]?.length)
      result[key] = subset.applicability[key];
  }
  const inherited = subset?.applicability?.classes;
  // Empty subset class lists describe class-independent audiences.
  if (
    inherited?.length ||
    Object.values(requirement.varies_by_class ?? {}).some(
      (v) => typeof v.applicable === "boolean",
    )
  ) {
    result.classes = applicableClasses(requirement, inherited);
  }
  return result;
}

function ruleMatchesApplicability(
  requirement: RequirementEntrySource,
  subset: SubsetSource | undefined,
  mapping: {
    id: string;
    source: {
      providerProfile?: RuleType;
      types?: readonly RuleTypeSelection[];
      classes?: readonly string[];
      affects?: readonly string[];
    };
  },
): boolean {
  if (mapping.source.providerProfile) return true;
  const effective = effectiveRuleApplicability(subset, requirement);
  if (effective.classes?.length === 0) return false;
  const dimensions = [
    [effective.types, sourceVersions(mapping)],
    [effective.classes, mappingClasses(mapping)],
    [effective.affects, mapping.source.affects ?? []],
  ] as const;
  return (
    dimensions.every(
      ([values, selected]) =>
        values === undefined ||
        !selected.length ||
        values.some((value) => matchesAny(value, [...selected])),
    ) &&
    requirementMatchesAffectedParties(requirement, [
      ...(mapping.source.affects ?? []),
    ])
  );
}

function humanizeStatus(value?: string): string {
  if (!value) {
    return "Unknown";
  }

  return value.charAt(0).toUpperCase() + value.slice(1);
}

function isApplicable(entry?: EffectiveEntrySource): boolean {
  return Boolean(entry?.is && entry.is.toLowerCase() !== "no");
}

function commonEffectiveEntry(
  info: InfoSource,
): EffectiveEntrySource | undefined {
  return info.effective;
}

function effectiveEntryForVersion(
  info: InfoSource,
  version: Version,
): EffectiveEntrySource | undefined {
  return commonEffectiveEntry(info) ?? info[version]?.effective;
}

function subsetsForVersions(
  info: InfoSource,
  versions: Version[],
): Record<string, SubsetSource> {
  const subsets: Record<string, SubsetSource> = { ...(info.subsets ?? {}) };

  for (const version of versions) {
    Object.assign(subsets, info[version]?.subsets ?? {});
  }

  return subsets;
}

function flowsForVersions(info: InfoSource, versions: Version[]): FlowSource[] {
  return [
    ...(info.flows ?? []),
    ...versions.flatMap((version) => info[version]?.flows ?? []),
  ];
}

export function slugifyTerm(term: string): string {
  return term
    .toLowerCase()
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9-]/g, "");
}

function relatedTermsGroupAnchorId(tag: string): string {
  return `related-terms-group-${slugifyTerm(tag)}`;
}

function slugifyHeading(heading: string): string {
  return slugifyTerm(heading.replace(/&/g, " and "));
}

function sectionAnchorId(labelKey: string, title: string): string {
  return slugifyHeading(title) || slugifyHeading(labelKey);
}

function sectionAnchorAttribute(labelKey: string, title: string): string {
  return `{#${sectionAnchorId(labelKey, title)}}`;
}

function requirementAnchorId(title: string): string {
  return slugifyHeading(title);
}

function buildSectionTableOfContents(
  sections: SectionViewModel[],
): TableOfContentsEntryViewModel[] {
  const sectionsWithRules = sections.filter(
    (section) => section.isSubsetSection && section.requirements.length > 0,
  );

  if (sectionsWithRules.length <= 1) {
    return [];
  }

  return sectionsWithRules.map((section) => ({
    title: section.title,
    href: `#${section.anchorId}`,
  }));
}

function buildDoNotLinkTermIndex(
  definitions: DefinitionsSource,
): DoNotLinkTermIndex {
  const terms = new Set<string>();

  for (const bucket of Object.values(definitions.data)) {
    for (const entry of Object.values(bucket ?? {})) {
      if (!entry.do_not_link) {
        continue;
      }

      for (const term of [entry.term, ...(entry.alts ?? [])]) {
        const termKey = slugifyTerm(term);
        if (termKey) {
          terms.add(termKey);
        }
      }
    }
  }

  return terms;
}

export function buildRuleIndex(rules: RulesDocument): RuleIndex {
  const index = new Map<string, RuleIndexEntry>();

  for (const [documentKey, document] of Object.entries(rules.FRR)) {
    for (const [bucketName, bucket] of Object.entries(document.data) as Array<
      [DataBucket, Record<string, Record<string, RequirementEntrySource>>]
    >) {
      for (const [subsetKey, requirements] of Object.entries(bucket ?? {})) {
        for (const [id, requirement] of Object.entries(requirements)) {
          if (index.has(id)) {
            throw new Error(`Duplicate FRR rule id: ${id}`);
          }

          const name = requirement.name ?? id;
          index.set(id, {
            id,
            name,
            anchorId: requirementAnchorId(name),
            documentKey,
            bucketName,
            subsetKey,
            requirement,
          });
        }
      }
    }
  }

  return index;
}

export function buildKsiIndex(rules: RulesDocument): KsiIndex {
  const index = new Map<string, KsiIndexEntry>();

  for (const [themeKey, theme] of Object.entries(rules.KSI)) {
    for (const [id, indicator] of Object.entries(theme.indicators ?? {})) {
      if (index.has(id)) {
        throw new Error(`Duplicate KSI indicator id: ${id}`);
      }

      const name = indicator.name ?? id;
      index.set(id, {
        id,
        name,
        anchorId: requirementAnchorId(name),
        themeKey,
        theme,
        indicator,
      });
    }
  }

  return index;
}

function ruleBucketMatchesMapping(
  bucketName: DataBucket,
  mapping: FrrRuleSourceMappingConfig,
): boolean {
  return configuredBuckets(mapping).includes(bucketName);
}

function ruleSubsetMatchesMapping(
  subsetKey: string,
  mapping: FrrRuleSourceMappingConfig,
): boolean {
  return (
    !mapping.source.sections || mapping.source.sections.includes(subsetKey)
  );
}

function renderRuleCandidatePath(
  mapping: RuleDocumentMappingConfig,
  document: RequirementDocumentSource,
): string {
  const needsDocumentKey =
    mapping.outputMode === "documents" ||
    mapping.output.includes("{FRR}") ||
    mapping.output.includes("{document}");

  return normalizeGeneratedPath(
    renderRuleDocumentOutput(
      mapping,
      needsDocumentKey ? document.info.web_name : undefined,
    ),
  );
}

function addRulePageCandidate(
  index: Map<string, RulePageCandidate[]>,
  ruleId: string,
  candidate: RulePageCandidate,
): void {
  const candidates = index.get(ruleId) ?? [];
  if (
    candidates.some(
      (existingCandidate) =>
        existingCandidate.mappingId === candidate.mappingId &&
        existingCandidate.relativePath === candidate.relativePath,
    )
  ) {
    return;
  }

  candidates.push(candidate);
  index.set(ruleId, candidates);
}

function addKsiPageCandidate(
  index: Map<string, KsiPageCandidate[]>,
  indicatorId: string,
  candidate: KsiPageCandidate,
): void {
  const candidates = index.get(indicatorId) ?? [];
  if (
    candidates.some(
      (existingCandidate) =>
        existingCandidate.mappingId === candidate.mappingId &&
        existingCandidate.relativePath === candidate.relativePath,
    )
  ) {
    return;
  }

  candidates.push(candidate);
  index.set(indicatorId, candidates);
}

function buildRulePageIndex(
  rulesFor: MappingRules,
  config: ToolConfig,
  ruleIndex: RuleIndex,
): RulePageIndex {
  const index = new Map<string, RulePageCandidate[]>();
  const mappings: Array<{
    mapping: FrrRuleSourceMappingConfig;
    relativePathForDocument: (document: RequirementDocumentSource) => string;
  }> = [
    ...config.generated.ruleDocuments.map((mapping) => ({
      mapping,
      relativePathForDocument: (document: RequirementDocumentSource) =>
        renderRuleCandidatePath(mapping, document),
    })),
    ...(config.generated.frrCollectionDocuments ?? []).map((mapping) => ({
      mapping,
      relativePathForDocument: () => normalizeGeneratedPath(mapping.output),
    })),
  ];

  for (const { mapping, relativePathForDocument } of mappings) {
    const rules = rulesFor(mapping);
    const entries = mapping.source.providerProfile ? buildRuleIndex(rules) : ruleIndex;
    if (mapping.source.collection !== "FRR") {
      continue;
    }

    for (const { key, document } of sourceDocuments(rules, mapping)) {
      const relativePath = relativePathForDocument(document);
      const subsets = subsetsForVersions(
        document.info,
        mappingVersions(mapping),
      );

      for (const [id, rule] of entries) {
        if (rule.documentKey !== key) {
          continue;
        }

        if (!ruleBucketMatchesMapping(rule.bucketName, mapping)) {
          continue;
        }

        if (!ruleSubsetMatchesMapping(rule.subsetKey, mapping)) {
          continue;
        }

        if (
          !ruleMatchesApplicability(
            rule.requirement,
            subsets[rule.subsetKey],
            mapping,
          )
        ) {
          continue;
        }

        addRulePageCandidate(index, id, {
          mappingId: mapping.id,
          relativePath,
          types: mappingVersions(mapping),
          affects: mapping.source.affects ?? [],
          linkTargetScope: mapping.linkTargetScope ?? "default",
        });
      }
    }
  }

  return index;
}

function cloneRulePageIndex(
  rulePageIndex: RulePageIndex,
): Map<string, RulePageCandidate[]> {
  const clonedIndex = new Map<string, RulePageCandidate[]>();

  for (const [ruleId, candidates] of rulePageIndex) {
    clonedIndex.set(ruleId, [...candidates]);
  }

  return clonedIndex;
}

function ruleMatchesRuleDocumentMapping(
  rules: RulesDocument,
  mapping: RuleDocumentMappingConfig,
  rule: RuleIndexEntry,
  selectedDocumentKeys: ReadonlySet<string>,
): boolean {
  if (!selectedDocumentKeys.has(rule.documentKey)) {
    return false;
  }

  const document = rules.FRR[rule.documentKey];
  if (!document) {
    return false;
  }

  if (!ruleBucketMatchesMapping(rule.bucketName, mapping)) {
    return false;
  }

  if (!ruleSubsetMatchesMapping(rule.subsetKey, mapping)) {
    return false;
  }

  const subsets = subsetsForVersions(document.info, mappingVersions(mapping));
  return ruleMatchesApplicability(
    rule.requirement,
    subsets[rule.subsetKey],
    mapping,
  );
}

function ruleDocumentMappingRuleIds(
  rules: RulesDocument,
  ruleIndex: RuleIndex,
  mapping: RuleDocumentMappingConfig,
): Set<string> {
  const selectedDocumentKeys = new Set(sourceDocumentKeys(rules, mapping));
  const ruleIds = new Set<string>();

  for (const [ruleId, rule] of ruleIndex) {
    if (
      ruleMatchesRuleDocumentMapping(rules, mapping, rule, selectedDocumentKeys)
    ) {
      ruleIds.add(ruleId);
    }
  }

  return ruleIds;
}

function missingRelatedRuleIdsForMapping(
  rules: RulesDocument,
  ruleIndex: RuleIndex,
  mapping: RuleDocumentMappingConfig,
): string[] {
  return missingRelatedRulesForMapping(rules, ruleIndex, mapping).map(
    (relatedRule) => relatedRule.id,
  );
}

function compareRelatedRuleIds(
  leftRuleId: string,
  rightRuleId: string,
  rules: RulesDocument,
  ruleIndex: RuleIndex,
): number {
  const leftRule = ruleIndex.get(leftRuleId);
  const rightRule = ruleIndex.get(rightRuleId);
  const leftDocument = leftRule ? rules.FRR[leftRule.documentKey] : undefined;
  const rightDocument = rightRule
    ? rules.FRR[rightRule.documentKey]
    : undefined;
  const leftDocumentName =
    leftDocument?.info.name ?? leftRule?.documentKey ?? "";
  const rightDocumentName =
    rightDocument?.info.name ?? rightRule?.documentKey ?? "";

  return (
    leftDocumentName.localeCompare(rightDocumentName) ||
    (leftRule?.subsetKey ?? "").localeCompare(rightRule?.subsetKey ?? "") ||
    leftRuleId.localeCompare(rightRuleId)
  );
}

function missingRelatedRulesForMapping(
  rules: RulesDocument,
  ruleIndex: RuleIndex,
  mapping: RuleDocumentMappingConfig,
): MissingRelatedRule[] {
  const includedRuleIds = ruleDocumentMappingRuleIds(rules, ruleIndex, mapping);
  const sourceRuleIdsByRelatedRuleId = new Map<string, Set<string>>();
  const configuredGroupSourceRuleIds = new Set<string>();

  for (const group of mapping.relatedRulesGroups ?? []) {
    if (!group.title.trim() || !group.sourceRuleIds.length) {
      throw new Error(
        `Related-rules groups for mapping "${mapping.id}" must include a title and at least one source rule ID.`,
      );
    }

    for (const sourceRuleId of group.sourceRuleIds) {
      if (!includedRuleIds.has(sourceRuleId)) {
        throw new Error(
          `Related-rules group "${group.title}" for mapping "${mapping.id}" references source rule "${sourceRuleId}", which is not included by the mapping.`,
        );
      }

      if (configuredGroupSourceRuleIds.has(sourceRuleId)) {
        throw new Error(
          `Related-rules source rule "${sourceRuleId}" is configured more than once for mapping "${mapping.id}".`,
        );
      }

      configuredGroupSourceRuleIds.add(sourceRuleId);
    }
  }

  for (const includedRuleId of includedRuleIds) {
    const includedRule = ruleIndex.get(includedRuleId);
    for (const relatedRuleId of includedRule?.requirement.related ?? []) {
      if (!ruleIndex.has(relatedRuleId) || includedRuleIds.has(relatedRuleId)) {
        continue;
      }

      const sourceRuleIds =
        sourceRuleIdsByRelatedRuleId.get(relatedRuleId) ?? new Set<string>();
      sourceRuleIds.add(includedRuleId);
      sourceRuleIdsByRelatedRuleId.set(relatedRuleId, sourceRuleIds);
    }
  }

  return Array.from(sourceRuleIdsByRelatedRuleId.entries())
    .map(([id, sourceRuleIds]) => ({
      id,
      sourceRuleIds: Array.from(sourceRuleIds).sort(),
    }))
    .sort((left, right) =>
      compareRelatedRuleIds(left.id, right.id, rules, ruleIndex),
    );
}

function relatedKsiIndicatorIdsForRuleDocumentMapping(
  rules: RulesDocument,
  ruleIndex: RuleIndex,
  ksiIndex: KsiIndex,
  mapping: RuleDocumentMappingConfig,
): string[] {
  const includedRuleIds = ruleDocumentMappingRuleIds(rules, ruleIndex, mapping);
  const relatedIndicatorIds = new Set<string>();

  for (const includedRuleId of includedRuleIds) {
    const includedRule = ruleIndex.get(includedRuleId);
    for (const relatedId of includedRule?.requirement.related ?? []) {
      if (ksiIndex.has(relatedId)) {
        relatedIndicatorIds.add(relatedId);
      }
    }
  }

  return Array.from(relatedIndicatorIds).sort((leftId, rightId) => {
    const leftIndicator = ksiIndex.get(leftId);
    const rightIndicator = ksiIndex.get(rightId);
    const leftThemeName =
      leftIndicator?.theme.name ?? leftIndicator?.themeKey ?? "";
    const rightThemeName =
      rightIndicator?.theme.name ?? rightIndicator?.themeKey ?? "";

    return (
      leftThemeName.localeCompare(rightThemeName) ||
      leftId.localeCompare(rightId)
    );
  });
}

function relatedKsiIndicatorIdsForKsiMapping(
  rules: RulesDocument,
  config: ToolConfig,
  ruleIndex: RuleIndex,
  ksiIndex: KsiIndex,
  mapping: KsiDocumentMappingConfig,
): Set<string> | undefined {
  const ruleDocumentMappingId =
    mapping.relatedIndicatorsFromRuleDocumentMappingId;
  if (!ruleDocumentMappingId) {
    return undefined;
  }

  const ruleMapping = config.generated.ruleDocuments.find(
    (candidate) => candidate.id === ruleDocumentMappingId,
  );
  if (!ruleMapping) {
    throw new Error(
      `KSI document mapping "${mapping.id}" references unknown rule document mapping "${ruleDocumentMappingId}".`,
    );
  }

  return new Set(
    relatedKsiIndicatorIdsForRuleDocumentMapping(
      rules,
      ruleIndex,
      ksiIndex,
      ruleMapping,
    ),
  );
}

function buildRelatedRulePageIndex(
  rules: RulesDocument,
  config: ToolConfig,
  ruleIndex: RuleIndex,
  baseRulePageIndex: RulePageIndex,
): RulePageIndex {
  const rulePageIndex = cloneRulePageIndex(baseRulePageIndex);

  for (const mapping of config.generated.ruleDocuments) {
    if (!mapping.relatedRulesOutput) {
      continue;
    }

    const relativePath = normalizeGeneratedPath(mapping.relatedRulesOutput);
    for (const ruleId of missingRelatedRuleIdsForMapping(
      rules,
      ruleIndex,
      mapping,
    )) {
      addRulePageCandidate(rulePageIndex, ruleId, {
        mappingId: mapping.id,
        relativePath,
        types: mappingVersions(mapping),
        affects: mapping.source.affects ?? [],
        linkTargetScope: mapping.linkTargetScope ?? "default",
      });
    }
  }

  return rulePageIndex;
}

function buildKsiPageIndex(
  rulesFor: MappingRules,
  config: ToolConfig,
  ruleIndex: RuleIndex,
  ksiIndex: KsiIndex,
): KsiPageIndex {
  const index = new Map<string, KsiPageCandidate[]>();

  for (const mapping of config.generated.ksiDocuments ?? []) {
    const rules = rulesFor(mapping);
    if (mapping.source.collection !== "KSI") {
      continue;
    }

    const relatedIndicatorIds = relatedKsiIndicatorIdsForKsiMapping(
      rules,
      config,
      ruleIndex,
      ksiIndex,
      mapping,
    );

    for (const { theme } of sourceKsiThemes(rules, mapping)) {
      const relativePath = normalizeGeneratedPath(
        ksiDocumentOutputMode(mapping) === "single"
          ? mapping.output
          : renderKsiDocumentOutput(mapping, theme),
      );

      for (const [indicatorId, indicator] of Object.entries(
        theme.indicators ?? {},
      )) {
        if (
          !indicatorMatchesKsiMapping(
            indicatorId,
            indicator,
            mapping,
            relatedIndicatorIds,
          )
        ) {
          continue;
        }

        addKsiPageCandidate(index, indicatorId, {
          mappingId: mapping.id,
          relativePath,
        });
      }
    }
  }

  return index;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function versionsOverlap(left: Version[], right: Version[]): boolean {
  return left.some((value) => right.includes(value));
}

function candidateScore(
  candidate: RulePageCandidate,
  targetRule: RuleIndexEntry,
  context: RuleLinkContext,
): number {
  let score = 0;
  const currentVersions = mappingVersions(context.currentMapping);

  if (candidate.relativePath === context.currentRelativePath) {
    score += 1000;
  }

  if (candidate.mappingId === context.currentMapping.id) {
    score += 500;
  }

  if (versionsOverlap(candidate.types, currentVersions)) {
    score += 100;
  }

  if (
    candidate.types.length === currentVersions.length &&
    candidate.types.every((version) => currentVersions.includes(version))
  ) {
    score += 25;
  }

  const currentAffects = context.currentMapping.source.affects ?? [];
  if (
    candidate.affects.length &&
    affectsFiltersOverlap(candidate.affects, currentAffects)
  ) {
    score += 75;
  }

  const targetAffects = targetRule.requirement.affects ?? [];
  if (
    candidate.affects.length &&
    affectsFiltersOverlap(candidate.affects, targetAffects)
  ) {
    score += 50;
  }

  if (
    shouldPreferReferenceRuleLinks(context.currentRelativePath) &&
    isReferenceRulePath(candidate.relativePath)
  ) {
    score += 2000;
  }

  return score;
}

function isReferenceRulePath(relativePath: string): boolean {
  return relativePath.split("/")[0] === "reference";
}

function isVersionSpecificRulePath(relativePath: string): boolean {
  return relativePath
    .split("/")
    .some((segment) => segment === "20x" || segment === "rev5");
}

function shouldPreferReferenceRuleLinks(relativePath: string): boolean {
  return (
    !isReferenceRulePath(relativePath) &&
    !isVersionSpecificRulePath(relativePath)
  );
}

function resolveRelatedRuleHref(
  targetRule: RuleIndexEntry,
  context: RuleLinkContext,
): string | undefined {
  const candidates = (context.rulePageIndex.get(targetRule.id) ?? []).filter(
    (candidate) => {
      if (
        candidate.linkTargetScope !== "sameMappingOnly" ||
        candidate.mappingId === context.currentMapping.id
      ) {
        return true;
      }

      return (
        shouldPreferReferenceRuleLinks(context.currentRelativePath) &&
        isReferenceRulePath(candidate.relativePath)
      );
    },
  );
  if (!candidates.length) {
    return undefined;
  }

  const bestCandidate = candidates
    .map((candidate, index) => ({
      candidate,
      index,
      score: candidateScore(candidate, targetRule, context),
    }))
    .sort(
      (left, right) => right.score - left.score || left.index - right.index,
    )[0]?.candidate;

  if (!bestCandidate) {
    return undefined;
  }

  if (bestCandidate.relativePath === context.currentRelativePath) {
    return `#${targetRule.anchorId}`;
  }

  const relativePath = toPosixPath(
    path.posix.relative(
      path.posix.dirname(context.currentRelativePath),
      bestCandidate.relativePath,
    ),
  );

  return `${relativePath}#${targetRule.anchorId}`;
}

function sharedPathPrefixLength(leftPath: string, rightPath: string): number {
  const leftSegments = leftPath.split("/");
  const rightSegments = rightPath.split("/");
  let length = 0;

  for (const [index, segment] of leftSegments.entries()) {
    if (rightSegments[index] !== segment) {
      break;
    }

    length += 1;
  }

  return length;
}

function ksiCandidateScore(
  candidate: KsiPageCandidate,
  context: RuleLinkContext,
): number {
  let score = 0;
  const currentDirectory = path.posix.dirname(context.currentRelativePath);
  const candidateDirectory = path.posix.dirname(candidate.relativePath);

  if (candidate.relativePath === context.currentRelativePath) {
    score += 1000;
  }

  if (candidateDirectory === currentDirectory) {
    score += 3000;
  }

  if (
    shouldPreferReferenceRuleLinks(context.currentRelativePath) &&
    isReferenceRulePath(candidate.relativePath)
  ) {
    score += 2000;
  }

  score += sharedPathPrefixLength(
    context.currentRelativePath,
    candidate.relativePath,
  );

  return score;
}

function resolveRelatedKsiHref(
  targetIndicator: KsiIndexEntry,
  context: RuleLinkContext,
): string | undefined {
  const candidates = context.ksiPageIndex.get(targetIndicator.id) ?? [];
  if (!candidates.length) {
    return undefined;
  }

  const bestCandidate = candidates
    .map((candidate, index) => ({
      candidate,
      index,
      score: ksiCandidateScore(candidate, context),
    }))
    .sort(
      (left, right) => right.score - left.score || left.index - right.index,
    )[0]?.candidate;

  if (!bestCandidate) {
    return undefined;
  }

  if (bestCandidate.relativePath === context.currentRelativePath) {
    return `#${targetIndicator.anchorId}`;
  }

  const relativePath = toPosixPath(
    path.posix.relative(
      path.posix.dirname(context.currentRelativePath),
      bestCandidate.relativePath,
    ),
  );

  return `${relativePath}#${targetIndicator.anchorId}`;
}

function linkRelatedRuleReferences(
  value: string,
  relatedRuleIds: string[] | undefined,
  context: RuleLinkContext | undefined,
): string {
  if (!context || !relatedRuleIds?.length) {
    return value;
  }

  let linkedValue = value;
  for (const relatedRuleId of relatedRuleIds) {
    const targetRule = context.ruleIndex.get(relatedRuleId);
    const targetKsiIndicator = context.ksiIndex.get(relatedRuleId);
    if (!targetRule && !targetKsiIndicator) {
      continue;
    }

    const href = targetRule
      ? resolveRelatedRuleHref(targetRule, context)
      : resolveRelatedKsiHref(targetKsiIndicator!, context);
    if (!href) {
      continue;
    }

    const label = `${relatedRuleId} (${targetRule?.name ?? targetKsiIndicator?.name})`;
    linkedValue = linkedValue.replace(
      new RegExp(`(?<!\\[)${escapeRegExp(label)}`, "g"),
      `[${label}](${href}){ data-preview }`,
    );
  }

  return linkedValue;
}

function linkRelatedRuleReferencesInList(
  values: string[] | undefined,
  relatedRuleIds: string[] | undefined,
  context: RuleLinkContext | undefined,
): string[] {
  return (values ?? []).map((value) =>
    linkRelatedRuleReferences(value, relatedRuleIds, context),
  );
}

const FORCE_TERM_ANCHORS = new Map(
  ["MUST NOT", "SHOULD NOT", "MUST", "SHOULD", "MAY"].map((term) => [
    term,
    slugifyTerm(term),
  ]),
);
const FORCE_TERM_PATTERN = new RegExp(
  `\\b(?:${Array.from(FORCE_TERM_ANCHORS.keys()).join("|")})\\b`,
  "g",
);

function linkForceTerms(value: string, definitionsHref: string): string {
  return value.replace(
    FORCE_TERM_PATTERN,
    (term) =>
      `[${term}](${definitionsHref}#${FORCE_TERM_ANCHORS.get(term)}){ data-preview }`,
  );
}

function linkRelatedRuleReferenceParagraphs(
  value: string | undefined,
  relatedRuleIds: string[] | undefined,
  context: RuleLinkContext | undefined,
  forceTermsDefinitionsHref?: string,
): string[] {
  const linkedValue = linkRelatedRuleReferences(
    value ?? "",
    relatedRuleIds,
    context,
  );

  return splitParagraphs(
    forceTermsDefinitionsHref === undefined
      ? linkedValue
      : linkForceTerms(linkedValue, forceTermsDefinitionsHref),
  );
}

function controlReferenceHref(
  controlId: string,
  context: ControlLinkContext | undefined,
): string {
  if (!context) {
    throw new Error(
      `Cannot link Rev5 control "${controlId}" without a full control reference context.`,
    );
  }

  const normalizedControlId = normalizeOscalControlId(controlId);
  const target = context.controlReferenceIndex.get(normalizedControlId);
  if (!target) {
    throw new Error(
      `Rev5 control "${controlId}" does not exist in the generated full control reference.`,
    );
  }

  const relativePath = toPosixPath(
    path.posix.relative(
      path.posix.dirname(context.currentRelativePath),
      target.relativePath,
    ),
  );
  return `${relativePath || path.posix.basename(target.relativePath)}#${target.anchorId}`;
}

function effectiveDateValue(value?: EffectiveDateScalarSource): string {
  return value === undefined ? "" : String(value);
}

function effectiveGraceEnds(date?: EffectiveDatesSource): string {
  const defaultDate = effectiveDateValue(date?.grace?.default);
  if (!defaultDate) {
    return "";
  }

  if (date?.grace?.until_next_assessment) {
    return `On the first FedRAMP independent assessment started after ${defaultDate}`;
  }

  return defaultDate;
}

function toDateLines(
  date: EffectiveDatesSource | undefined,
): Array<{ label: string; value: string }> {
  const lines: Array<{ label: string; value: string }> = [];
  const addLine = (label: string, value: string): void => {
    if (value) {
      lines.push({ label, value });
    }
  };

  addLine(
    "Optional Adoption Allowed",
    effectiveDateValue(date?.optional_adoption),
  );
  addLine("Obtaining Initial Certification", effectiveDateValue(date?.obtain));
  addLine(
    "Maintaining Ongoing Certification",
    effectiveDateValue(date?.maintain),
  );
  addLine("Grace Period Ends", effectiveGraceEnds(date));

  return lines;
}

function toClassApplicabilityLines(
  classes: EffectiveEntrySource["class"],
): Array<{ label: string; value: string }> {
  return Object.entries(classes ?? {}).map(([className, entry]) => ({
    label: `Class ${className.toUpperCase()}`,
    value: entry.applies_in_full
      ? "Applies in full"
      : `Limited to ${entry.applies?.join(", ") ?? "specified requirements"}`,
  }));
}

function toEffectiveEntries(
  info: InfoSource,
  versions: Version[],
): EffectiveEntryViewModel[] {
  const commonEntry = commonEffectiveEntry(info);
  if (commonEntry) {
    return [toEffectiveEntryViewModel(commonEntry, humanizeVersions(versions))];
  }

  return versions
    .map((version): EffectiveEntryViewModel | null => {
      const entry = info[version]?.effective;
      if (!entry) {
        return null;
      }

      return toEffectiveEntryViewModel(entry, humanizeVersion(version));
    })
    .filter((entry): entry is EffectiveEntryViewModel => entry !== null);
}

function toEffectiveEntryViewModel(
  entry: EffectiveEntrySource,
  audienceLabel: string,
): EffectiveEntryViewModel {
  const viewModel: EffectiveEntryViewModel = {
    audienceLabel,
    statusLabel: humanizeStatus(entry.is),
    dateLines: toDateLines(entry.date),
    classLines: toClassApplicabilityLines(entry.class),
    comments: entry.comments ?? [],
    warnings: entry.warnings ?? [],
  };

  if (entry.current_status) {
    viewModel.currentStatus = entry.current_status;
  }

  if (entry.signup_url) {
    viewModel.signupUrl = entry.signup_url;
  }

  return viewModel;
}

function mermaidNodeId(value: string): string {
  const normalized = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");

  return `node_${normalized || "unnamed"}`;
}

function mermaidQuotedValue(value: string): string {
  return value
    .replaceAll("\\", "\\\\")
    .replaceAll('"', '\\"')
    .replaceAll("\r", " ")
    .replaceAll("\n", "<br/>");
}

function mermaidEdgeLabel(step: FlowStepSource): string {
  return step.description?.trim() ?? "";
}

function mermaidNodeShape(
  nodeId: string,
  label: string,
  nodeType: FlowNodeType,
): string {
  const quotedLabel = mermaidQuotedValue(label);

  if (nodeType === "decision") {
    return `  ${nodeId}{"${quotedLabel}"}`;
  }

  if (nodeType === "start" || nodeType === "end") {
    return `  ${nodeId}(["${quotedLabel}"])`;
  }

  return `  ${nodeId}("${quotedLabel}")`;
}

function normalizeFlowNodeLabel(label: string): string {
  return label.trim().replace(/[.]+$/g, "").toLowerCase();
}

function flowNodeType(
  flow: FlowSource,
  label: string,
  outgoingSteps: FlowStepSource[],
  incomingSteps: FlowStepSource[],
): FlowNodeType {
  const configuredNodeType = flow.nodes?.[label];
  if (configuredNodeType) {
    return configuredNodeType;
  }

  const normalizedLabel = normalizeFlowNodeLabel(label);
  const matchedNodeType = Object.entries(flow.nodes ?? {}).find(
    ([nodeLabel]) => normalizeFlowNodeLabel(nodeLabel) === normalizedLabel,
  )?.[1];
  if (matchedNodeType) {
    return matchedNodeType;
  }

  if (outgoingSteps.length > 1) {
    return "decision";
  }

  if (!outgoingSteps.length || label.toLowerCase().includes("complete")) {
    return "end";
  }

  if (!incomingSteps.length) {
    return "start";
  }

  return "process";
}

function buildRequirementIndex(
  sections: SectionViewModel[],
): Map<string, RequirementViewModel> {
  const requirements = new Map<string, RequirementViewModel>();

  for (const section of sections) {
    for (const requirement of section.requirements) {
      requirements.set(requirement.id, requirement);
    }
  }

  return requirements;
}

function buildFlowMermaidLines(
  flow: FlowSource,
  requirementIndex: ReadonlyMap<string, RequirementViewModel>,
): string[] {
  const steps = (flow.steps ?? []).filter((step) => step.from || step.to);
  const nodeLabels = Array.from(
    new Set(
      steps
        .flatMap((step) => [step.from, step.to])
        .filter((value): value is string => Boolean(value?.trim())),
    ),
  );
  const nodeIds = new Map(
    nodeLabels.map((label) => [label, mermaidNodeId(label)] as const),
  );
  const lines = ["flowchart TD"];

  for (const label of nodeLabels) {
    const nodeId = nodeIds.get(label);
    if (!nodeId) {
      continue;
    }

    const outgoingSteps = steps.filter((step) => step.from === label);
    const incomingSteps = steps.filter((step) => step.to === label);
    const requirement = requirementIndex.get(label);
    const displayLabel = requirement
      ? `${label}<br/>${requirement.title}`
      : label;

    lines.push(
      mermaidNodeShape(
        nodeId,
        displayLabel,
        flowNodeType(flow, label, outgoingSteps, incomingSteps),
      ),
    );
  }

  for (const step of steps) {
    const from = step.from ? nodeIds.get(step.from) : undefined;
    const to = step.to ? nodeIds.get(step.to) : undefined;
    if (!from || !to) {
      continue;
    }

    const label = mermaidEdgeLabel(step);
    lines.push(
      label
        ? `  ${from} -->|"${mermaidQuotedValue(label)}"| ${to}`
        : `  ${from} --> ${to}`,
    );
  }

  for (const [label, requirement] of requirementIndex) {
    const nodeId = nodeIds.get(label);
    if (!nodeId) {
      continue;
    }

    lines.push(
      `  click ${nodeId} href "#${requirement.anchorId}" "${mermaidQuotedValue(`Jump to ${label}`)}"`,
    );
  }

  return lines;
}

function buildFlowViewModels(
  info: InfoSource,
  versions: Version[],
  requirementIndex: ReadonlyMap<string, RequirementViewModel>,
): FlowViewModel[] {
  return flowsForVersions(info, versions)
    .map((flow, index): FlowViewModel | null => {
      const steps = (flow.steps ?? [])
        .map((step) => ({
          line: [step.from, step.description, step.to]
            .filter((value): value is string => Boolean(value?.trim()))
            .join(" -> "),
        }))
        .filter((step) => step.line);

      if (!steps.length) {
        return null;
      }

      return {
        title: flow.activity ?? `Flow ${index + 1}`,
        descriptionParagraphs: splitParagraphs(flow.description),
        steps,
        mermaidLines: buildFlowMermaidLines(flow, requirementIndex),
      };
    })
    .filter((flow): flow is FlowViewModel => flow !== null);
}

function toChangeLog(updated: ChangeLogSource[] = []) {
  return updated
    .filter((entry) => entry.date || entry.comment || entry.prev)
    .map((entry) => ({
      date: entry.date ?? "Undated",
      comment: entry.comment ?? "",
      issue: entry.issue,
      previousValue: entry.prev,
    }));
}

function formatEntryDuration(entry: VariantSource): string | undefined {
  if (entry.timeframe_num !== undefined)
    return formatDuration(entry.timeframe_type, entry.timeframe_num);
  if (
    entry.timeframe_num_min !== undefined &&
    entry.timeframe_num_max !== undefined
  ) {
    return `${formatDuration(entry.timeframe_type, entry.timeframe_num_min)} to ${formatDuration(entry.timeframe_type, entry.timeframe_num_max)}`;
  }
  return undefined;
}

function artifactGroups(
  artifacts?: Record<string, string[]>,
): Array<{ label: string; items: string[] }> {
  return Object.entries(artifacts ?? {}).map(([label, items]) => ({
    label: label === "all" ? "" : label,
    items,
  }));
}

function formatDuration(
  timeframeType: string | undefined,
  timeframeNum: number | string | undefined,
): string {
  if (timeframeNum === undefined) {
    return "";
  }

  const amount = String(timeframeNum);
  const durationLabels: Record<string, [string, string]> = {
    bizdays: ["business day", "business days"],
    days: ["day", "days"],
    hours: ["hour", "hours"],
    months: ["month", "months"],
    weeks: ["week", "weeks"],
    years: ["year", "years"],
  };
  const labels = timeframeType ? durationLabels[timeframeType] : undefined;
  if (labels) {
    return `${amount} ${amount === "1" ? labels[0] : labels[1]}`;
  }

  return timeframeType ? `${amount} ${timeframeType}` : amount;
}

function formatTimeframe(entry?: PainTimeframeEntrySource): string {
  return formatDuration(entry?.timeframe_type, entry?.timeframe_num);
}

function painTimeframeColumnLabel(key: string): string {
  const labels: Record<string, string> = {
    fir: "Final Incident Report",
    iir: "Initial Incident Report",
    irv_lev: "LEV + IRV",
    nirv_lev: "LEV + NIRV",
    nlev: "NLEV",
    oir: "Ongoing Incident Report",
  };

  return labels[key] ?? titleCase(key);
}

function painTimeframeColumnTooltip(key: string): string | undefined {
  const tooltips: Record<string, string> = {
    irv_lev:
      "Likely Exploitable Vulnerability (LEV) + Internet-Reachable Vulnerability (IRV)",
    nirv_lev:
      "Likely Exploitable Vulnerability (LEV) + Not Internet-Reachable Vulnerability (NIRV)",
    nlev: "Not Likely Exploitable Vulnerability (NLEV)",
  };

  return tooltips[key];
}

function normalizePainTimeframes(
  painTimeframes?: PainTimeframesSource,
): Pick<VariantViewModel, "painTimeframeColumns" | "painTimeframeRows"> {
  if (!painTimeframes) {
    return { painTimeframeColumns: [], painTimeframeRows: [] };
  }

  if (Array.isArray(painTimeframes)) {
    return {
      painTimeframeColumns: [
        { label: "LEV + IRV", tooltip: painTimeframeColumnTooltip("irv_lev") },
        {
          label: "LEV + NIRV",
          tooltip: painTimeframeColumnTooltip("nirv_lev"),
        },
        { label: "NLEV", tooltip: painTimeframeColumnTooltip("nlev") },
      ],
      painTimeframeRows: painTimeframes.map((timeframe) => ({
        pain: String(timeframe.pain ?? ""),
        cells: [
          String(timeframe.max_days_irv_lev ?? ""),
          String(timeframe.max_days_nirv_lev ?? ""),
          String(timeframe.max_days_nlev ?? ""),
        ],
      })),
    };
  }

  const columnOrder = ["irv_lev", "nirv_lev", "nlev", "iir", "oir", "fir"];
  const columnKeys = Array.from(
    new Set(
      Object.values(painTimeframes).flatMap((group) => Object.keys(group)),
    ),
  ).sort((left, right) => {
    const leftIndex = columnOrder.indexOf(left);
    const rightIndex = columnOrder.indexOf(right);

    if (leftIndex === -1 && rightIndex === -1) {
      return left.localeCompare(right);
    }

    if (leftIndex === -1) {
      return 1;
    }

    if (rightIndex === -1) {
      return -1;
    }

    return leftIndex - rightIndex;
  });

  return {
    painTimeframeColumns: columnKeys.map((key) => ({
      label: painTimeframeColumnLabel(key),
      tooltip: painTimeframeColumnTooltip(key),
    })),
    painTimeframeRows: Object.entries(painTimeframes)
      .sort(([left], [right]) => Number(right) - Number(left))
      .map(([pain, group]) => ({
        pain,
        cells: columnKeys.map((key) => formatTimeframe(group[key])),
      }))
      .filter((row) => row.cells.some(Boolean)),
  };
}

function buildRev5ControlFamilies(
  source: Rev5ControlsListSource | undefined,
  catalog: OscalCatalog | undefined,
  controlLinkContext: ControlLinkContext | undefined,
  sourceLabel: string,
): Rev5ControlFamilyViewModel[] {
  if (!source) {
    return [];
  }

  if (!catalog) {
    throw new Error(
      `${sourceLabel} includes rev5_controls_list, but no OSCAL catalog is available.`,
    );
  }

  return Object.entries(source).map(([familyId, controlIds]) => {
    const normalizedFamilyId = familyId.toUpperCase();
    const family = catalog.families.get(normalizedFamilyId);
    if (!family) {
      throw new Error(
        `${sourceLabel} references OSCAL control family "${familyId}", but that family does not exist in the local catalog.`,
      );
    }

    return {
      id: normalizedFamilyId,
      title: family.title,
      controls: controlIds.map((sourceControlId) => {
        const controlId = normalizeOscalControlId(sourceControlId);
        const control = family.controls.get(controlId);
        if (!control) {
          throw new Error(
            `${sourceLabel} lists Rev5 control "${sourceControlId}" under family "${familyId}", but that control does not exist in that family in the local OSCAL catalog.`,
          );
        }

        return {
          id: sourceControlId,
          title: control.title,
          href: controlReferenceHref(controlId, controlLinkContext),
        };
      }),
    };
  });
}

function buildVariantViewModel(
  title: string,
  entry: VariantSource,
  relatedRuleIds: string[] | undefined,
  ruleLinkContext: RuleLinkContext | undefined,
  controlLinkContext: ControlLinkContext | undefined,
  requirementId: string,
  forceTermsDefinitionsHref?: string,
): VariantViewModel {
  const painTimeframes = normalizePainTimeframes(entry.pain_timeframes);

  return {
    title,
    force: entry.force,
    schema: toRequirementSchema(entry.schema),
    artifacts: artifactGroups(entry.artifacts),
    statementParagraphs: linkRelatedRuleReferenceParagraphs(
      entry.statement,
      relatedRuleIds,
      ruleLinkContext,
      forceTermsDefinitionsHref,
    ),
    numberedItems: linkRelatedRuleReferencesInList(
      entry.following_information,
      relatedRuleIds,
      ruleLinkContext,
    ),
    bulletItems: linkRelatedRuleReferencesInList(
      entry.following_information_bullets,
      relatedRuleIds,
      ruleLinkContext,
    ),
    rev5ControlFamilies: buildRev5ControlFamilies(
      entry.rev5_controls_list,
      ruleLinkContext?.oscalCatalog,
      controlLinkContext,
      `${requirementId} ${title}`,
    ),
    effectiveDateLines: toDateLines(entry.effective_date),
    timeframe: formatEntryDuration(entry),
    ...painTimeframes,
    noteParagraphs: linkRelatedRuleReferenceParagraphs(
      entry.note,
      relatedRuleIds,
      ruleLinkContext,
    ),
    notes: linkRelatedRuleReferencesInList(
      entry.notes,
      relatedRuleIds,
      ruleLinkContext,
    ),
  };
}

function buildVariantSections(
  requirementId: string,
  entry: RequirementEntrySource,
  ruleLinkContext?: RuleLinkContext,
  controlLinkContext?: ControlLinkContext,
  selectedClasses: string[] = [],
  forceTermsDefinitionsHref?: string,
): VariantViewModel[] {
  const sections: VariantViewModel[] = [];
  const relatedRuleIds = entry.related;

  for (const [levelName, levelEntry] of Object.entries(
    entry.varies_by_level ?? {},
  )) {
    sections.push(
      buildVariantViewModel(
        titleCase(levelName),
        levelEntry,
        relatedRuleIds,
        ruleLinkContext,
        controlLinkContext,
        requirementId,
        forceTermsDefinitionsHref,
      ),
    );
  }

  return sections;
}

function toNotifications(
  notifications: NotificationSource[] = [],
): NotificationViewModel[] {
  const methodLabels: Record<NotificationSource["method"], string> = {
    email: "email",
    form: "form",
    update: "an update",
    varies: "the appropriate recipient-specific method",
    web: "the web",
  };

  return notifications.map((notification) => {
    const target = notification.target.trim();
    const sourceName = notification.name.trim();
    const href =
      notification.url ??
      (/^https?:\/\//i.test(target)
        ? target
        : notification.method === "email" && /^[^@\s]+@[^@\s]+$/.test(target)
          ? `mailto:${target}`
          : undefined);
    const targetDetail =
      !href && target && target.toLowerCase() !== sourceName.toLowerCase()
        ? ` (${target})`
        : undefined;
    const name = targetDetail ? sourceName.replace(/[.!?]+$/, "") : sourceName;

    return {
      optional: notification.optional === true,
      note: notification.note?.trim(),
      party: notification.party,
      methodLabel: methodLabels[notification.method],
      name,
      linkLabel: sourceName.replace(/([\\[\]])/g, "\\$1"),
      href,
      targetDetail,
    };
  });
}

function toRequirementSchema(
  schema: RequirementSchemaSource | undefined,
): RequirementSchemaViewModel | undefined {
  if (!schema?.name || !schema.url) {
    return undefined;
  }

  return {
    name: schema.name,
    url: schema.url,
  };
}

function buildRequirementReference(
  entry: RequirementEntrySource,
  rulesRelativePath: string,
): RequirementViewModel["reference"] {
  if (!entry.reference) {
    return undefined;
  }

  if (entry.reference_url) {
    return {
      label: entry.reference,
      url: entry.reference_url,
    };
  }

  if (entry.reference_url_web_name) {
    return {
      label: entry.reference,
      url: `${rulesRelativePath}${entry.reference_url_web_name}/`,
    };
  }

  return undefined;
}

function buildTermLinks(
  terms: string[] = [],
  definitionsRelativePath: string,
  doNotLinkTerms: DoNotLinkTermIndex,
): TermLinkViewModel[] {
  return terms
    .filter((term) => !doNotLinkTerms.has(slugifyTerm(term)))
    .map((term) => ({
      label: term,
      href: `${definitionsRelativePath}#${slugifyTerm(term)}`,
    }));
}

function renderedRuleClasses(
  entry: RequirementEntrySource,
  subset: SubsetSource | undefined,
  mapping: FrrRuleSourceMappingConfig,
): string[] {
  const selected = mappingClasses(mapping);
  if (mapping.source.providerProfile) return selected;
  const effective = effectiveRuleApplicability(subset, entry).classes;
  return (selected.length ? selected : (effective ?? [])).filter(
    (c) => !effective || effective.includes(c),
  );
}

function buildRequirementViewModel(
  id: string,
  entry: RequirementEntrySource,
  definitionsRelativePath: string,
  rulesRelativePath: string,
  doNotLinkTerms: DoNotLinkTermIndex,
  ruleLinkContext?: RuleLinkContext,
  selectedClasses: string[] = [],
  controlLinkContext?: ControlLinkContext,
  linkStatementForceTerms = true,
): RequirementViewModel {
  const classes = selectedClasses.length
    ? selectedClasses
    : ["A", "B", "C", "D"];
  if (!entry.varies_by_class) {
    const model = buildResolvedRequirementViewModel(
      id, entry, definitionsRelativePath, rulesRelativePath, doNotLinkTerms,
      ruleLinkContext, selectedClasses, controlLinkContext, linkStatementForceTerms,
    );
    model.hideForceMetadata = linkStatementForceTerms;
    if (ruleLinkContext && selectedClasses.length) model.applicableClasses = selectedClasses;
    return model;
  }
  const resolved = classes.map((c) => resolveClassContent(entry, c));
  const content = (value: RequirementEntrySource) =>
    JSON.stringify(
      CLASS_CONTENT_FIELDS.filter((key) => key !== "force").map(
        (key) => value[key],
      ),
    );
  const sameContent = resolved.every(
    (value) => content(value) === content(resolved[0]!),
  );
  const base = sameContent ? resolved[0]! : { ...entry };
  delete base.varies_by_class;
  if (!sameContent) for (const key of CLASS_CONTENT_FIELDS) delete base[key];
  const model = buildResolvedRequirementViewModel(
    id,
    base,
    definitionsRelativePath,
    rulesRelativePath,
    doNotLinkTerms,
    ruleLinkContext,
    [],
    controlLinkContext,
    linkStatementForceTerms,
  );
  if (!sameContent) {
    const links =
      controlLinkContext ??
      (ruleLinkContext
        ? {
            currentRelativePath: ruleLinkContext.currentRelativePath,
            controlReferenceIndex: ruleLinkContext.controlReferenceIndex,
          }
        : undefined);
    model.variantSections = [
      ...resolved.map((value, index) =>
        buildVariantViewModel(
          `Class ${classes[index]}`,
          value,
          entry.related,
          ruleLinkContext,
          links,
          id,
          linkStatementForceTerms ? definitionsRelativePath : undefined,
        ),
      ),
      ...model.variantSections,
    ];
  } else if (resolved.some((value) => value.force !== resolved[0]!.force)) {
    model.force = undefined;
    model.classForces = resolved.flatMap((value, index) =>
      value.force ? [{ className: classes[index]!, force: value.force }] : [],
    );
  }
  if (ruleLinkContext && selectedClasses.length)
    model.applicableClasses = [...selectedClasses];
  if (linkStatementForceTerms) {
    model.hideForceMetadata = true;
    const pageClasses = ruleLinkContext
      ? mappingClasses(ruleLinkContext.currentMapping)
      : selectedClasses;
    model.applicabilityNotes = Object.entries(entry.varies_by_class ?? {})
      .filter(
        ([className]) =>
          pageClasses.length !== 1 ||
          pageClasses[0] === className.toUpperCase(),
      )
      .flatMap(([className, variant]) =>
        variant.applicable === true
          ? [`This rule also applies for Class ${className.toUpperCase()}.`]
          : variant.applicable === false
            ? [`This rule does not apply for Class ${className.toUpperCase()}.`]
            : [],
      );
  }
  return model;
}

function buildResolvedRequirementViewModel(
  id: string,
  entry: RequirementEntrySource,
  definitionsRelativePath: string,
  rulesRelativePath: string,
  doNotLinkTerms: DoNotLinkTermIndex,
  ruleLinkContext?: RuleLinkContext,
  selectedClasses: string[] = [],
  controlLinkContext?: ControlLinkContext,
  linkStatementForceTerms = true,
): RequirementViewModel {
  const title = entry.name ?? id;
  const relatedRuleIds = entry.related;
  const forceTermsDefinitionsHref = linkStatementForceTerms
    ? definitionsRelativePath
    : undefined;
  const resolvedControlLinkContext =
    controlLinkContext ??
    (ruleLinkContext
      ? {
          currentRelativePath: ruleLinkContext.currentRelativePath,
          controlReferenceIndex: ruleLinkContext.controlReferenceIndex,
        }
      : undefined);

  return {
    id,
    anchorId: requirementAnchorId(title),
    title,
    formerId: entry.fka,
    changelog: toChangeLog(entry.updated),
    force: entry.force,
    artifacts: artifactGroups(entry.artifacts),
    ...normalizePainTimeframes(entry.pain_timeframes),
    statementParagraphs: linkRelatedRuleReferenceParagraphs(
      entry.statement,
      relatedRuleIds,
      ruleLinkContext,
      forceTermsDefinitionsHref,
    ),
    variantSections: buildVariantSections(
      id,
      entry,
      ruleLinkContext,
      resolvedControlLinkContext,
      selectedClasses,
      forceTermsDefinitionsHref,
    ),
    effectiveDateLines: toDateLines(entry.effective_date),
    timeframe: formatEntryDuration(entry),
    numberedItems: linkRelatedRuleReferencesInList(
      entry.following_information,
      relatedRuleIds,
      ruleLinkContext,
    ),
    bulletItems: linkRelatedRuleReferencesInList(
      entry.following_information_bullets,
      relatedRuleIds,
      ruleLinkContext,
    ),
    rev5ControlFamilies: buildRev5ControlFamilies(
      entry.rev5_controls_list,
      ruleLinkContext?.oscalCatalog,
      resolvedControlLinkContext,
      id,
    ),
    noteParagraphs: linkRelatedRuleReferenceParagraphs(
      entry.note,
      relatedRuleIds,
      ruleLinkContext,
    ),
    notes: linkRelatedRuleReferencesInList(
      entry.notes,
      relatedRuleIds,
      ruleLinkContext,
    ),
    dangerParagraphs: splitParagraphs(entry.danger),
    notifications: toNotifications(entry.notification),
    schema: toRequirementSchema(entry.schema),
    correctiveActions: entry.corrective_actions ?? [],
    affects: entry.affects ?? [],
    controlLinks: (entry.controls ?? []).map((controlId) => ({
      label: displayOscalControlId(controlId),
      url: controlReferenceHref(controlId, resolvedControlLinkContext),
    })),
    reference: buildRequirementReference(entry, rulesRelativePath),
    examples: (entry.examples ?? []).map((example) => ({
      title: example.id ?? "Example",
      keyTests: example.key_tests ?? [],
      examples: example.examples ?? [],
    })),
    terms: buildTermLinks(entry.terms, definitionsRelativePath, doNotLinkTerms),
  };
}

function buildDefinitionViewModel(
  id: string,
  entry: DefinitionEntrySource,
): DefinitionViewModel {
  const relatedTermsGroup = entry.tag?.trim();

  return {
    id,
    anchorId: slugifyTerm(entry.term),
    term: entry.term,
    formerId: entry.fka,
    changelog: toChangeLog(entry.updated),
    definitionParagraphs: splitParagraphs(entry.definition),
    noteParagraphs: splitParagraphs(entry.note),
    notes: entry.notes ?? [],
    reference:
      entry.reference && (entry.reference_url || entry.referenceurl)
        ? {
            label: entry.reference,
            url: entry.reference_url ?? entry.referenceurl ?? "",
          }
        : undefined,
    relatedTermsGroup: relatedTermsGroup
      ? {
          label: relatedTermsGroup,
          href: `#${relatedTermsGroupAnchorId(relatedTermsGroup)}`,
        }
      : undefined,
    alternateTerms: entry.alts ?? [],
  };
}

function sortDefinitionViewModels(
  definitions: DefinitionViewModel[],
): DefinitionViewModel[] {
  return definitions.sort(
    (left, right) =>
      left.term.localeCompare(right.term) || left.id.localeCompare(right.id),
  );
}

function buildDefinitionViewModelsFromEntries(
  entries: Array<[string, DefinitionEntrySource]>,
): DefinitionViewModel[] {
  return sortDefinitionViewModels(
    entries.map(([id, entry]) => buildDefinitionViewModel(id, entry)),
  );
}

function buildImportantRelatedTermViewModelsFromEntries(
  entries: Array<[string, DefinitionEntrySource]>,
): ImportantRelatedTermViewModel[] {
  const taggedTerms = new Map<string, TermLinkViewModel[]>();

  for (const [, entry] of entries) {
    const tag = entry.tag?.trim();

    if (!tag) {
      continue;
    }

    const terms = taggedTerms.get(tag) ?? [];
    terms.push({
      label: entry.term,
      href: `#${slugifyTerm(entry.term)}`,
    });
    taggedTerms.set(tag, terms);
  }

  return Array.from(taggedTerms.entries())
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([tag, terms]) => ({
      tag,
      anchorId: relatedTermsGroupAnchorId(tag),
      terms: terms.sort((left, right) => left.label.localeCompare(right.label)),
    }));
}

function definitionDocumentTypes(
  mapping: DefinitionDocumentMappingConfig,
): Version[] {
  return configuredVersions(mapping.source.types);
}

function configuredDefinitionEntries(
  definitions: DefinitionsSource,
  mapping: DefinitionDocumentMappingConfig,
): Array<[string, DefinitionEntrySource]> {
  const entries: Array<[string, DefinitionEntrySource]> = [];

  for (const bucketName of configuredTypeBuckets(
    definitionDocumentTypes(mapping),
    mapping.source.includeAll,
    mapping.source.allPosition,
  )) {
    entries.push(...Object.entries(definitions.data[bucketName] ?? {}));
  }

  return entries;
}

function buildSectionViewModels(
  document: RequirementDocumentSource,
  version: Version,
  definitionsRelativePath: string,
  rulesRelativePath: string,
  doNotLinkTerms: DoNotLinkTermIndex,
): SectionViewModel[] {
  const sections = new Map<string, SectionViewModel>();

  const subsets = subsetsForVersions(document.info, [version]);

  for (const bucketName of [version, "all"] as const) {
    const bucket = document.data[bucketName];
    if (!bucket) {
      continue;
    }

    for (const [subsetKey, requirements] of Object.entries(bucket)) {
      const existingSection = sections.get(subsetKey);
      const subset = subsets[subsetKey];
      const section = existingSection ?? {
        title: subset?.name ?? subsetKey,
        anchorId: sectionAnchorId(subsetKey, subset?.name ?? subsetKey),
        anchorAttribute: sectionAnchorAttribute(
          subsetKey,
          subset?.name ?? subsetKey,
        ),
        isSubsetSection: true,
        descriptionParagraphs: splitParagraphs(subset?.description),
        applicabilityGroups: subsetApplicabilityGroups(subset, {
          id: `legacy-${version}`,
          source: { types: [version] },
        }),
        requirements: [],
      };

      for (const [id, requirement] of Object.entries(requirements)) {
        section.requirements.push(
          buildRequirementViewModel(
            id,
            requirement,
            definitionsRelativePath,
            rulesRelativePath,
            doNotLinkTerms,
          ),
        );
      }

      sections.set(subsetKey, section);
    }
  }

  return Array.from(sections.values());
}

function normalizeGeneratedPath(relativePath: string): string {
  if (path.isAbsolute(relativePath)) {
    throw new Error(`Generated output must be relative: ${relativePath}`);
  }

  const normalizedPath = path.normalize(relativePath);
  if (
    normalizedPath === "." ||
    normalizedPath.startsWith("..") ||
    path.isAbsolute(normalizedPath)
  ) {
    throw new Error(`Generated output must stay inside src: ${relativePath}`);
  }

  return toPosixPath(normalizedPath);
}

function resolveGeneratedOutputPath(
  config: ToolConfig,
  relativePath: string,
): string {
  const srcPath = resolveToolPath(config.paths.src);
  const outputPath = path.resolve(srcPath, relativePath);
  assertPathInside(srcPath, outputPath, "Generated output");
  return outputPath;
}

function configuredBuckets(mapping: FrrRuleSourceMappingConfig): DataBucket[] {
  return configuredTypeBuckets(
    mappingVersions(mapping),
    mapping.source.includeAll,
    mapping.source.allPosition,
  );
}

function configuredTypeBuckets(
  types: Version[],
  includeAll = true,
  allPosition: "first" | "last" = "last",
): DataBucket[] {
  if (!includeAll) {
    return types;
  }

  return allPosition === "first" ? ["all", ...types] : [...types, "all"];
}

function matchesAny(value: string, allowedValues: string[]): boolean {
  return allowedValues.some(
    (allowedValue) => allowedValue.toLowerCase() === value.toLowerCase(),
  );
}

function affectsFiltersOverlap(left: string[], right: string[]): boolean {
  return left.some((value) => matchesAny(value, right));
}

function requirementMatchesAffectedParties(
  requirement: RequirementEntrySource,
  affects: string[],
): boolean {
  if (!affects.length) {
    return true;
  }

  return (requirement.affects ?? []).some((affectedParty) =>
    matchesAny(affectedParty, affects),
  );
}

function buildConfiguredSectionViewModels(
  document: RequirementDocumentSource,
  mapping: FrrRuleSourceMappingConfig,
  doNotLinkTerms: DoNotLinkTermIndex,
  ruleLinkContext: RuleLinkContext,
): SectionViewModel[] {
  const sections = new Map<string, SectionViewModel>();
  const allowedSections = mapping.source.sections;
  const definitionsHref = mapping.definitionsHref ?? "definitions/";
  const rulesHref = mapping.rulesHref ?? "";
  const subsets = subsetsForVersions(document.info, mappingVersions(mapping));

  for (const bucketName of configuredBuckets(mapping)) {
    const bucket = document.data[bucketName];
    if (!bucket) {
      continue;
    }

    for (const [subsetKey, requirements] of Object.entries(bucket)) {
      if (allowedSections && !allowedSections.includes(subsetKey)) {
        continue;
      }

      const subset = subsets[subsetKey];
      const section = sections.get(subsetKey) ?? {
        title: subset?.name ?? subsetKey,
        anchorId: sectionAnchorId(subsetKey, subset?.name ?? subsetKey),
        anchorAttribute: sectionAnchorAttribute(
          subsetKey,
          subset?.name ?? subsetKey,
        ),
        isSubsetSection: true,
        descriptionParagraphs: splitParagraphs(subset?.description),
        applicabilityGroups: [],
        requirements: [],
      };

      for (const [id, requirement] of Object.entries(requirements)) {
        if (
          !ruleMatchesApplicability(requirement, subsets[subsetKey], mapping)
        ) {
          continue;
        }

        mergeApplicabilityGroups(
          section.applicabilityGroups,
          subsetApplicabilityGroups(
            { applicability: effectiveRuleApplicability(subset, requirement) },
            mapping,
          ),
        );
        section.requirements.push(
          buildRequirementViewModel(
            id,
            requirement,
            definitionsHref,
            rulesHref,
            doNotLinkTerms,
            ruleLinkContext,
            renderedRuleClasses(
              requirement,
              subsets[subsetKey],
              mapping,
            ),
          ),
        );
      }

      if (section.requirements.length) {
        sections.set(subsetKey, section);
      }
    }
  }

  return Array.from(sections.values());
}

function documentHasRequirementAffecting(
  document: RequirementDocumentSource,
  versions: Version[],
  affects: string[],
  allowedSections?: string[],
): boolean {
  const subsets = subsetsForVersions(document.info, versions);
  const mapping = {
    id: "audience-selection",
    source: { types: versions, affects },
  };

  for (const bucketName of configuredTypeBuckets(versions, true, "first")) {
    const bucket = document.data[bucketName];
    if (!bucket) {
      continue;
    }

    for (const [subsetKey, sectionRequirements] of Object.entries(bucket)) {
      if (allowedSections && !allowedSections.includes(subsetKey)) {
        continue;
      }

      for (const requirement of Object.values(sectionRequirements)) {
        if (
          ruleMatchesApplicability(requirement, subsets[subsetKey], mapping)
        ) {
          return true;
        }
      }
    }
  }

  return false;
}

function buildDocumentGroupedSectionViewModel(
  document: RequirementDocumentSource,
  mapping: FrrRuleSourceMappingConfig,
  doNotLinkTerms: DoNotLinkTermIndex,
  ruleLinkContext: RuleLinkContext,
): SectionViewModel | null {
  const requirements: RequirementViewModel[] = [];
  const allowedSections = mapping.source.sections;
  const definitionsHref = mapping.definitionsHref ?? "definitions/";
  const rulesHref = mapping.rulesHref ?? "";
  const subsets = subsetsForVersions(document.info, mappingVersions(mapping));
  const applicabilityGroups: ApplicabilityGroupViewModel[] = [];

  for (const bucketName of configuredBuckets(mapping)) {
    const bucket = document.data[bucketName];
    if (!bucket) {
      continue;
    }

    for (const [subsetKey, sectionRequirements] of Object.entries(bucket)) {
      if (allowedSections && !allowedSections.includes(subsetKey)) {
        continue;
      }

      const subset = subsets[subsetKey];
      const matchingRequirements = Object.entries(sectionRequirements).filter(
        ([, requirement]) =>
          ruleMatchesApplicability(requirement, subsets[subsetKey], mapping),
      );
      if (!matchingRequirements.length) {
        continue;
      }

      mergeApplicabilityGroups(
        applicabilityGroups,
        matchingRequirements.flatMap(([, requirement]) =>
          subsetApplicabilityGroups(
            { applicability: effectiveRuleApplicability(subset, requirement) },
            mapping,
          ),
        ),
      );

      for (const [id, requirement] of matchingRequirements) {
        requirements.push(
          buildRequirementViewModel(
            id,
            requirement,
            definitionsHref,
            rulesHref,
            doNotLinkTerms,
            ruleLinkContext,
            renderedRuleClasses(
              requirement,
              subsets[subsetKey],
              mapping,
            ),
          ),
        );
      }
    }
  }

  if (!requirements.length) {
    return null;
  }

  return {
    title: document.info.name,
    anchorId: sectionAnchorId(
      document.info.short_name ?? document.info.web_name,
      document.info.name,
    ),
    anchorAttribute: sectionAnchorAttribute(
      document.info.short_name ?? document.info.web_name,
      document.info.name,
    ),
    isSubsetSection: false,
    descriptionParagraphs: [],
    applicabilityGroups,
    requirements,
  };
}

function sourceDocumentKeys(
  rules: RulesDocument,
  mapping: FrrDocumentSelectionMappingConfig,
  mappingLabel = "Rule document mapping",
): string[] {
  const { document, documents } = mapping.source;
  let selectedDocumentKeys: string[];

  if (documents === "ALL") {
    selectedDocumentKeys = Object.keys(rules.FRR);
  } else if (Array.isArray(documents)) {
    if (!documents.length) {
      throw new Error(
        `${mappingLabel} "${mapping.id}" must specify at least one source document.`,
      );
    }

    selectedDocumentKeys = documents;
  } else if (document) {
    selectedDocumentKeys = [document];
  } else {
    throw new Error(
      `${mappingLabel} "${mapping.id}" must specify source.document, source.documents, or source.documents: "ALL".`,
    );
  }

  return filterIgnoredDocumentKeys(
    rules,
    mapping,
    selectedDocumentKeys,
    mappingLabel,
  );
}

type IgnorableFrrDocumentMapping = {
  id: string;
  source: {
    ignoreDocuments?: unknown;
  };
};

function filterIgnoredDocumentKeys(
  rules: RulesDocument,
  mapping: IgnorableFrrDocumentMapping,
  selectedDocumentKeys: string[],
  mappingLabel: string,
): string[] {
  const ignoredDocumentKeys = normalizeIgnoredDocumentKeys(
    mapping,
    mappingLabel,
  );
  if (!ignoredDocumentKeys.length) {
    return selectedDocumentKeys;
  }

  for (const ignoredDocumentKey of ignoredDocumentKeys) {
    if (!rules.FRR[ignoredDocumentKey]) {
      throw new Error(`Unknown FRR document: ${ignoredDocumentKey}`);
    }
  }

  const filteredDocumentKeys = selectedDocumentKeys.filter(
    (documentKey) => !ignoredDocumentKeys.includes(documentKey),
  );
  if (!filteredDocumentKeys.length) {
    throw new Error(
      `${mappingLabel} "${mapping.id}" ignored every selected FRR document.`,
    );
  }

  return filteredDocumentKeys;
}

function normalizeIgnoredDocumentKeys(
  mapping: IgnorableFrrDocumentMapping,
  mappingLabel: string,
): string[] {
  const { ignoreDocuments } = mapping.source as { ignoreDocuments?: unknown };

  if (Array.isArray(ignoreDocuments)) {
    if (!ignoreDocuments.length) {
      throw new Error(
        `${mappingLabel} "${mapping.id}" must specify at least one ignored source document when source.ignoreDocuments is present.`,
      );
    }

    if (
      !ignoreDocuments.every((documentKey) => typeof documentKey === "string")
    ) {
      throw new Error(
        `${mappingLabel} "${mapping.id}" must specify source.ignoreDocuments as an array of FRR document keys.`,
      );
    }

    return ignoreDocuments;
  }

  if (ignoreDocuments !== undefined) {
    throw new Error(
      `${mappingLabel} "${mapping.id}" must specify source.ignoreDocuments as an array of FRR document keys.`,
    );
  }

  return [];
}

interface SourceDocument {
  key: string;
  document: RequirementDocumentSource;
}

function sourceDocuments(
  rules: RulesDocument,
  mapping: FrrDocumentSelectionMappingConfig,
  mappingLabel = "Rule document mapping",
): SourceDocument[] {
  return sourceDocumentKeys(rules, mapping, mappingLabel).map((documentKey) => {
    const document = rules.FRR[documentKey];
    if (!document) {
      throw new Error(`Unknown FRR document: ${documentKey}`);
    }

    return {
      key: documentKey,
      document,
    };
  });
}

function deadlineSourceDocumentKeys(
  rules: RulesDocument,
  mapping: DeadlineDocumentMappingConfig,
): string[] {
  const { documents } = mapping.source;
  let selectedDocumentKeys: string[];

  if (documents === "ALL") {
    selectedDocumentKeys = Object.keys(rules.FRR);
  } else if (Array.isArray(documents)) {
    if (!documents.length) {
      throw new Error(
        `Deadline document mapping "${mapping.id}" must specify at least one source document.`,
      );
    }

    selectedDocumentKeys = documents;
  } else {
    throw new Error(
      `Deadline document mapping "${mapping.id}" must specify source.documents or source.documents: "ALL".`,
    );
  }

  return filterIgnoredDocumentKeys(
    rules,
    mapping,
    selectedDocumentKeys,
    "Deadline document mapping",
  );
}

function sourceDeadlineDocuments(
  rules: RulesDocument,
  mapping: DeadlineDocumentMappingConfig,
): SourceDocument[] {
  return deadlineSourceDocumentKeys(rules, mapping)
    .map((documentKey) => {
      const document = rules.FRR[documentKey];
      if (!document) {
        throw new Error(`Unknown FRR document: ${documentKey}`);
      }

      return {
        key: documentKey,
        document,
      };
    })
    .filter(({ document }) =>
      documentHasRequirementAffecting(
        document,
        deadlineDocumentTypes(mapping),
        mapping.source.affects ?? [],
      ),
    );
}

function referenceIndexSourceDocumentKeys(
  rules: RulesDocument,
  mapping: ReferenceIndexDocumentMappingConfig,
): string[] {
  const { documents } = mapping.source;
  let selectedDocumentKeys: string[];

  if (documents === "ALL" || documents === undefined) {
    selectedDocumentKeys = Object.keys(rules.FRR);
  } else if (Array.isArray(documents)) {
    if (!documents.length) {
      throw new Error(
        `Reference index document mapping "${mapping.id}" must specify at least one source document.`,
      );
    }

    selectedDocumentKeys = documents;
  } else {
    throw new Error(
      `Reference index document mapping "${mapping.id}" must specify source.documents as an array of FRR document keys or "ALL".`,
    );
  }

  return filterIgnoredDocumentKeys(
    rules,
    mapping,
    selectedDocumentKeys,
    "Reference index document mapping",
  );
}

function sourceReferenceIndexDocuments(
  rules: RulesDocument,
  mapping: ReferenceIndexDocumentMappingConfig,
): SourceDocument[] {
  return referenceIndexSourceDocumentKeys(rules, mapping).map((documentKey) => {
    const document = rules.FRR[documentKey];
    if (!document) {
      throw new Error(`Unknown FRR document: ${documentKey}`);
    }

    return {
      key: documentKey,
      document,
    };
  });
}

function markdownTableCell(value: string): string {
  return value.replace(/\s+/g, " ").replace(/\|/g, "\\|").trim();
}

function ruleMappingMatchesDeadlineAudience(
  ruleMapping: RuleDocumentMappingConfig,
  deadlineMapping: DeadlineDocumentMappingConfig,
): boolean {
  // Deadline pages cover all classes and need an equally broad destination.
  if (mappingClasses(ruleMapping).length) return false;
  const deadlineAffects = deadlineMapping.source.affects ?? [];
  if (!deadlineAffects.length) {
    return true;
  }

  const ruleAffects = ruleMapping.source.affects ?? [];
  if (!ruleAffects.length) {
    return false;
  }

  return affectsFiltersOverlap(deadlineAffects, ruleAffects);
}

function ruleMappingIncludesSourceDocument(
  rules: RulesDocument,
  ruleMapping: RuleDocumentMappingConfig,
  documentKey: string,
): boolean {
  return sourceDocumentKeys(rules, ruleMapping).includes(documentKey);
}

function matchingDeadlineRuleDocumentPath(
  sourceDocument: SourceDocument,
  version: Version,
  rules: RulesDocument,
  config: ToolConfig,
  deadlineMapping: DeadlineDocumentMappingConfig,
): string {
  const matchingRuleMapping = config.generated.ruleDocuments.find(
    (ruleMapping) => {
      if (ruleMapping.source.collection !== "FRR") {
        return false;
      }

      if (!mappingVersions(ruleMapping).includes(version)) {
        return false;
      }

      if (!ruleMappingMatchesDeadlineAudience(ruleMapping, deadlineMapping)) {
        return false;
      }

      if (
        !ruleMappingIncludesSourceDocument(
          rules,
          ruleMapping,
          sourceDocument.key,
        )
      ) {
        return false;
      }

      return documentHasRequirementAffecting(
        sourceDocument.document,
        [version],
        ruleMapping.source.affects ?? [],
        ruleMapping.source.sections,
      );
    },
  );

  const targetMapping =
    matchingRuleMapping ??
    config.generated.ruleDocuments.find(
      (candidate) =>
        candidate.source.collection === "FRR" &&
        !mappingClasses(candidate).length &&
        !candidate.source.affects?.length &&
        mappingVersions(candidate).includes(version) &&
        ruleMappingIncludesSourceDocument(rules, candidate, sourceDocument.key),
    );
  if (!targetMapping) {
    throw new Error(
      `Deadline mapping "${deadlineMapping.id}" has no all-class ruleset destination for ${sourceDocument.key}.`,
    );
  }

  return normalizeGeneratedPath(
    renderRuleDocumentOutput(
      targetMapping,
      sourceDocument.document.info.web_name,
    ),
  );
}

function deadlineDate(
  entry: EffectiveEntrySource,
  key: "obtain" | "maintain" | "optional_adoption",
): string {
  return effectiveDateValue(entry.date?.[key]);
}

function deadlineGraceEnds(entry: EffectiveEntrySource): string {
  return effectiveGraceEnds(entry.date);
}

function deadlineCell(
  value: string,
  dateValue = value,
): { date?: string; label: string } {
  const format = (iso: string) => {
    const date = new Date(`${iso}T00:00:00Z`);
    if (
      !Number.isFinite(date.getTime()) ||
      date.toISOString().slice(0, 10) !== iso
    )
      return iso;
    return new Intl.DateTimeFormat("en-US", {
      year: "numeric",
      month: "long",
      day: "numeric",
      timeZone: "UTC",
    }).format(date);
  };
  return {
    date:
      /^\d{4}-\d{2}-\d{2}$/.test(dateValue) && format(dateValue) !== dateValue
        ? dateValue
        : undefined,
    label: markdownTableCell(value.replace(/\b\d{4}-\d{2}-\d{2}\b/g, format)),
  };
}

function deadlineDisplayName(info: InfoSource): string {
  const shortName = info.short_name?.trim();
  if (!shortName) {
    return info.name;
  }

  return `${info.name} (${shortName})`;
}

function referenceIndexBuckets(
  mapping: ReferenceIndexDocumentMappingConfig,
): DataBucket[] {
  return configuredTypeBuckets(
    sourceVersions(mapping),
    mapping.source.includeAll,
    mapping.source.allPosition,
  );
}

function referenceIndexMatchingEntries(
  document: RequirementDocumentSource,
  mapping: ReferenceIndexDocumentMappingConfig,
): Array<{
  subsetKey: string;
  ruleId: string;
  requirement: RequirementEntrySource;
}> {
  const entries: Array<{
    subsetKey: string;
    ruleId: string;
    requirement: RequirementEntrySource;
  }> = [];
  const subsets = subsetsForVersions(document.info, sourceVersions(mapping));
  const allowedSections = mapping.source.sections;

  for (const bucketName of referenceIndexBuckets(mapping)) {
    const bucket = document.data[bucketName];
    if (!bucket) {
      continue;
    }

    for (const [subsetKey, requirements] of Object.entries(bucket)) {
      if (allowedSections && !allowedSections.includes(subsetKey)) {
        continue;
      }

      for (const [ruleId, requirement] of Object.entries(requirements)) {
        if (
          !ruleMatchesApplicability(requirement, subsets[subsetKey], mapping)
        ) {
          continue;
        }

        entries.push({ subsetKey, ruleId, requirement });
      }
    }
  }

  return entries;
}

function referenceIndexSubsetCount(
  entries: Array<{ subsetKey: string }>,
): number {
  return new Set(entries.map((entry) => entry.subsetKey)).size;
}

function referenceIndexRuleCount(entries: Array<{ ruleId: string }>): number {
  return new Set(entries.map((entry) => entry.ruleId)).size;
}

function latestReferenceIndexUpdateDate(
  entries: Array<{ requirement: RequirementEntrySource }>,
): string {
  const dates: string[] = [];

  for (const { requirement } of entries) {
    for (const change of requirement.updated ?? []) {
      if (change.date) {
        dates.push(change.date);
      }
    }
  }

  return dates.sort().at(-1) ?? "";
}

function referenceIndexRuleDocumentMappingIds(
  mapping: ReferenceIndexDocumentMappingConfig,
): string[] {
  const ids = [
    ...(mapping.ruleDocumentMappingId ? [mapping.ruleDocumentMappingId] : []),
    ...(mapping.ruleDocumentMappingIds ?? []),
  ];
  const uniqueIds = Array.from(new Set(ids));

  if (uniqueIds.length !== ids.length) {
    throw new Error(
      `Reference index document mapping "${mapping.id}" has duplicate rule document mapping ids.`,
    );
  }

  return uniqueIds;
}

function referenceIndexRuleDocumentMappings(
  config: ToolConfig,
  mapping: ReferenceIndexDocumentMappingConfig,
): RuleDocumentMappingConfig[] {
  const ids = referenceIndexRuleDocumentMappingIds(mapping);
  if (!ids.length) {
    return [];
  }

  return ids.map((id) => {
    const ruleMapping = config.generated.ruleDocuments.find(
      (entry) => entry.id === id,
    );
    if (!ruleMapping) {
      throw new Error(
        `Reference index document mapping "${mapping.id}" references unknown rule document mapping "${id}".`,
      );
    }

    if (ruleMapping.outputMode !== "documents") {
      throw new Error(
        `Reference index document mapping "${mapping.id}" must reference rule document mappings with outputMode: "documents".`,
      );
    }

    return ruleMapping;
  });
}

function documentHasRequirementsForRuleMapping(
  document: RequirementDocumentSource,
  mapping: FrrRuleSourceMappingConfig,
): boolean {
  const subsets = subsetsForVersions(document.info, mappingVersions(mapping));
  const allowedSections = mapping.source.sections;

  for (const bucketName of configuredBuckets(mapping)) {
    const bucket = document.data[bucketName];
    if (!bucket) {
      continue;
    }

    for (const [subsetKey, requirements] of Object.entries(bucket)) {
      if (allowedSections && !allowedSections.includes(subsetKey)) {
        continue;
      }

      for (const requirement of Object.values(requirements)) {
        if (
          ruleMatchesApplicability(requirement, subsets[subsetKey], mapping)
        ) {
          return true;
        }
      }
    }
  }

  return false;
}

function ruleDocumentMappingLinkLabel(
  mapping: RuleDocumentMappingConfig,
): string {
  const classes = mappingClasses(mapping);
  if (classes.length === 1) {
    return `Class ${classes[0]}`;
  }

  if (classes.length > 1) {
    return `Classes ${classes.join(", ")}`;
  }

  return "Ruleset";
}

function referenceIndexRuleLinks(
  sourceDocument: SourceDocument,
  pageRelativePath: string,
  rules: RulesDocument,
  config: ToolConfig,
  mapping: ReferenceIndexDocumentMappingConfig,
): Array<{ label: string; href: string }> {
  const ruleMappings = referenceIndexRuleDocumentMappings(config, mapping);
  if (!ruleMappings.length) {
    return [
      {
        label: "Ruleset",
        href: `${sourceDocument.document.info.web_name}.md`,
      },
    ];
  }

  return ruleMappings
    .filter((ruleMapping) => {
      if (
        !ruleMappingIncludesSourceDocument(
          rules,
          ruleMapping,
          sourceDocument.key,
        )
      ) {
        return false;
      }

      return documentHasRequirementsForRuleMapping(
        sourceDocument.document,
        ruleMapping,
      );
    })
    .map((ruleMapping) => {
      const targetRelativePath = normalizeGeneratedPath(
        renderRuleDocumentOutput(
          ruleMapping,
          sourceDocument.document.info.web_name,
        ),
      );

      return {
        label: ruleDocumentMappingLinkLabel(ruleMapping),
        href: relativeGeneratedHref(pageRelativePath, targetRelativePath),
      };
    });
}

function buildReferenceIndexRows(
  sourceDocuments: SourceDocument[],
  pageRelativePath: string,
  rules: RulesDocument,
  config: ToolConfig,
  mapping: ReferenceIndexDocumentMappingConfig,
): ReferenceIndexRowViewModel[] {
  return sourceDocuments
    .map((sourceDocument): ReferenceIndexRowViewModel | null => {
      const { document } = sourceDocument;
      const matchingEntries = referenceIndexMatchingEntries(document, mapping);
      if (!matchingEntries.length) {
        return null;
      }
      const links = referenceIndexRuleLinks(
        sourceDocument,
        pageRelativePath,
        rules,
        config,
        mapping,
      );
      if (!links.length) {
        return null;
      }

      return {
        acronym: markdownTableCell(document.info.short_name ?? ""),
        name: markdownTableCell(document.info.name),
        href: links[0]?.href ?? "",
        links,
        multipleLinks: links.length > 1,
        status: markdownTableCell(humanizeStatus(document.info.status)),
        counts: `Subsets: ${referenceIndexSubsetCount(
          matchingEntries,
        )}<br>Rules: ${referenceIndexRuleCount(matchingEntries)}`,
        updated: markdownTableCell(
          latestReferenceIndexUpdateDate(matchingEntries),
        ),
      };
    })
    .filter((row): row is ReferenceIndexRowViewModel => row !== null)
    .sort((left, right) => left.acronym.localeCompare(right.acronym));
}

function buildDeadlineRowViewModel(
  sourceDocument: SourceDocument,
  version: Version,
  pageRelativePath: string,
  rules: RulesDocument,
  config: ToolConfig,
  mapping: DeadlineDocumentMappingConfig,
): DeadlineRowViewModel | null {
  const { document } = sourceDocument;
  const entry = effectiveEntryForVersion(document.info, version);
  if (!entry) {
    return null;
  }

  const rulePageRelativePath = matchingDeadlineRuleDocumentPath(
    sourceDocument,
    version,
    rules,
    config,
    mapping,
  );
  const rulesRelativePath = toPosixPath(
    path.posix.relative(
      path.posix.dirname(pageRelativePath),
      rulePageRelativePath,
    ),
  );

  return {
    dates: {
      optionalAdoption: deadlineCell(deadlineDate(entry, "optional_adoption")),
      obtain: deadlineCell(deadlineDate(entry, "obtain")),
      maintain: deadlineCell(deadlineDate(entry, "maintain")),
      graceEnds: deadlineCell(
        deadlineGraceEnds(entry),
        effectiveDateValue(entry.date?.grace?.default),
      ),
    },
    shortName: markdownTableCell(document.info.short_name ?? ""),
    displayName: markdownTableCell(deadlineDisplayName(document.info)),
    href: rulesRelativePath,
    optionalAdoption: markdownTableCell(
      deadlineDate(entry, "optional_adoption"),
    ),
    obtain: markdownTableCell(deadlineDate(entry, "obtain")),
    maintain: markdownTableCell(deadlineDate(entry, "maintain")),
    graceEnds: markdownTableCell(deadlineGraceEnds(entry)),
  };
}

function buildDeadlineTables(
  sourceDocuments: SourceDocument[],
  version: Version,
  pageRelativePath: string,
  rules: RulesDocument,
  config: ToolConfig,
  mapping: DeadlineDocumentMappingConfig,
): DeadlineTableViewModel[] {
  const rows = sourceDocuments
    .map((sourceDocument, index) => ({
      index,
      row: buildDeadlineRowViewModel(
        sourceDocument,
        version,
        pageRelativePath,
        rules,
        config,
        mapping,
      ),
    }))
    .filter(
      (entry): entry is { index: number; row: DeadlineRowViewModel } =>
        entry.row !== null,
    )
    .sort((left, right) => {
      if (!left.row.maintain && !right.row.maintain) {
        return left.index - right.index;
      }

      if (!left.row.maintain) {
        return 1;
      }

      if (!right.row.maintain) {
        return -1;
      }

      return (
        left.row.maintain.localeCompare(right.row.maintain) ||
        left.index - right.index
      );
    })
    .map((entry) => entry.row);

  if (!rows.length) {
    return [];
  }

  return [
    {
      title: `${humanizeVersion(version)} Deadlines`,
      rows,
    },
  ];
}

function taggedDocumentSummaryTypes(
  mapping: TaggedDocumentSummaryMappingConfig,
): Version[] {
  return configuredVersions(mapping.source.types);
}

function taggedDocumentSummaryTags(
  mapping: TaggedDocumentSummaryMappingConfig,
): string[] {
  const tags = [
    ...(mapping.source.tag ? [mapping.source.tag] : []),
    ...(mapping.source.tags ?? []),
  ]
    .map((tag) => tag.trim())
    .filter(Boolean);
  const uniqueTags = Array.from(new Set(tags));

  if (!uniqueTags.length) {
    throw new Error(
      `Tagged document summary mapping "${mapping.id}" must specify source.tag or source.tags.`,
    );
  }

  return uniqueTags;
}

function taggedDocumentSummaryBuckets(
  mapping: TaggedDocumentSummaryMappingConfig,
): DataBucket[] {
  return configuredTypeBuckets(
    taggedDocumentSummaryTypes(mapping),
    mapping.source.includeAll,
    mapping.source.allPosition,
  );
}

function documentMatchesTaggedDocumentSummaryTag(
  document: RequirementDocumentSource,
  mapping: TaggedDocumentSummaryMappingConfig,
): boolean {
  const tag = document.info.tag?.trim();
  return Boolean(tag && matchesAny(tag, taggedDocumentSummaryTags(mapping)));
}

function taggedSummaryApplicableRuleCount(
  document: RequirementDocumentSource,
  mapping: TaggedDocumentSummaryMappingConfig,
): number {
  const matchingRuleIds = new Set<string>();
  const allowedSections = mapping.source.sections;
  const subsets = subsetsForVersions(
    document.info,
    taggedDocumentSummaryTypes(mapping),
  );

  for (const bucketName of taggedDocumentSummaryBuckets(mapping)) {
    const bucket = document.data[bucketName];
    if (!bucket) {
      continue;
    }

    for (const [subsetKey, sectionRequirements] of Object.entries(bucket)) {
      if (allowedSections && !allowedSections.includes(subsetKey)) {
        continue;
      }

      for (const [ruleId, requirement] of Object.entries(sectionRequirements)) {
        if (
          ruleMatchesApplicability(requirement, subsets[subsetKey], mapping)
        ) {
          matchingRuleIds.add(ruleId);
        }
      }
    }
  }

  return matchingRuleIds.size;
}

function documentHasTaggedSummaryRequirement(
  document: RequirementDocumentSource,
  mapping: TaggedDocumentSummaryMappingConfig,
): boolean {
  return taggedSummaryApplicableRuleCount(document, mapping) > 0;
}

function sourceTaggedDocumentSummaryDocuments(
  rules: RulesDocument,
  mapping: TaggedDocumentSummaryMappingConfig,
): SourceDocument[] {
  return sourceDocuments(rules, mapping, "Tagged document summary mapping")
    .filter(({ document }) =>
      documentMatchesTaggedDocumentSummaryTag(document, mapping),
    )
    .filter(({ document }) =>
      documentHasTaggedSummaryRequirement(document, mapping),
    );
}

function ruleMappingMatchesTaggedSummaryAudience(
  ruleMapping: RuleDocumentMappingConfig,
  summaryMapping: TaggedDocumentSummaryMappingConfig,
): boolean {
  // Summary pages cover all classes and must not link to a single-class subset.
  if (mappingClasses(ruleMapping).length) return false;
  const summaryAffects = summaryMapping.source.affects ?? [];
  if (!summaryAffects.length) {
    return true;
  }

  const ruleAffects = ruleMapping.source.affects ?? [];
  if (!ruleAffects.length) {
    return false;
  }

  return affectsFiltersOverlap(summaryAffects, ruleAffects);
}

function matchingTaggedSummaryRuleDocumentPath(
  sourceDocument: SourceDocument,
  rules: RulesDocument,
  config: ToolConfig,
  summaryMapping: TaggedDocumentSummaryMappingConfig,
): string | undefined {
  for (const version of taggedDocumentSummaryTypes(summaryMapping)) {
    const matchingRuleMapping = config.generated.ruleDocuments.find(
      (ruleMapping) => {
        if (ruleMapping.source.collection !== "FRR") {
          return false;
        }

        if (!mappingVersions(ruleMapping).includes(version)) {
          return false;
        }

        if (
          !ruleMappingMatchesTaggedSummaryAudience(ruleMapping, summaryMapping)
        ) {
          return false;
        }

        if (
          !ruleMappingIncludesSourceDocument(
            rules,
            ruleMapping,
            sourceDocument.key,
          )
        ) {
          return false;
        }

        return documentHasRequirementAffecting(
          sourceDocument.document,
          [version],
          ruleMapping.source.affects ?? [],
          ruleMapping.source.sections,
        );
      },
    );

    if (matchingRuleMapping) {
      return normalizeGeneratedPath(
        renderRuleDocumentOutput(
          matchingRuleMapping,
          sourceDocument.document.info.web_name,
        ),
      );
    }
  }

  return undefined;
}

function relativeGeneratedHref(
  fromRelativePath: string,
  toRelativePath: string,
): string {
  return toPosixPath(
    path.posix.relative(path.posix.dirname(fromRelativePath), toRelativePath),
  );
}

function taggedSummaryCell(
  document: RequirementDocumentSource,
  applicableRuleCount: number,
): string {
  const purpose = markdownTableCell(document.info.purpose ?? "");
  const ruleCount = `**Applicable Rules:** ${applicableRuleCount}`;

  return purpose ? `${purpose}<br><br>${ruleCount}` : ruleCount;
}

function buildTaggedDocumentSummaryRows(
  sourceDocuments: SourceDocument[],
  pageRelativePath: string,
  rules: RulesDocument,
  config: ToolConfig,
  mapping: TaggedDocumentSummaryMappingConfig,
): {
  rows: TaggedDocumentSummaryRowViewModel[];
  documents: RequirementDocumentSource[];
  stats: TaggedDocumentSummaryStatsViewModel;
} {
  const rows: TaggedDocumentSummaryRowViewModel[] = [];
  const documents: RequirementDocumentSource[] = [];
  let totalApplicableRules = 0;

  for (const sourceDocument of sourceDocuments) {
    const rulePageRelativePath = matchingTaggedSummaryRuleDocumentPath(
      sourceDocument,
      rules,
      config,
      mapping,
    );
    if (!rulePageRelativePath) {
      continue;
    }

    const { document } = sourceDocument;
    const href = relativeGeneratedHref(pageRelativePath, rulePageRelativePath);
    const applicableRuleCount = taggedSummaryApplicableRuleCount(
      document,
      mapping,
    );
    rows.push({
      label: markdownTableCell(deadlineDisplayName(document.info)),
      href,
      summary: taggedSummaryCell(document, applicableRuleCount),
      applicableRuleCount,
    });
    totalApplicableRules += applicableRuleCount;

    documents.push(document);
  }

  return {
    rows,
    documents,
    stats: {
      rulesetCount: rows.length,
      ruleCount: totalApplicableRules,
    },
  };
}

function buildConfiguredSections(
  documents: RequirementDocumentSource[],
  mapping: FrrRuleSourceMappingConfig,
  doNotLinkTerms: DoNotLinkTermIndex,
  ruleLinkContext: RuleLinkContext,
): SectionViewModel[] {
  if (documents.length === 1) {
    const [document] = documents;
    if (!document) {
      throw new Error(
        `Rule document mapping "${mapping.id}" matched no FRR documents.`,
      );
    }

    return buildConfiguredSectionViewModels(
      document,
      mapping,
      doNotLinkTerms,
      ruleLinkContext,
    );
  }

  const groupBy = mapping.source.groupBy ?? "document";

  if (groupBy === "document") {
    return documents
      .map((document) =>
        buildDocumentGroupedSectionViewModel(
          document,
          mapping,
          doNotLinkTerms,
          ruleLinkContext,
        ),
      )
      .filter((section): section is SectionViewModel => section !== null);
  }

  return documents.flatMap((document) =>
    buildConfiguredSectionViewModels(
      document,
      mapping,
      doNotLinkTerms,
      ruleLinkContext,
    ),
  );
}

function buildDocumentContext(
  title: string,
  options: Partial<DocumentViewModel>,
): DocumentViewModel {
  return {
    title,
    introduction: options.introduction?.trim() || undefined,
    description: options.description,
    purpose: options.purpose,
    pictoSource: options.pictoSource,
    pictoSpan: options.pictoSpan,
    tags: options.tags ?? [],
    purposeParagraphs: options.purposeParagraphs ?? [],
    tableOfContents: options.tableOfContents ?? [],
    effectiveEntries: options.effectiveEntries ?? [],
    flows: options.flows ?? [],
    isDefinitionDocument: options.isDefinitionDocument ?? false,
    isRequirementsDocument: options.isRequirementsDocument ?? false,
    isKsiDocument: options.isKsiDocument ?? false,
    isControlDocument: options.isControlDocument ?? false,
    isControlFamilyDocument: options.isControlFamilyDocument ?? false,
    isFullControlReferenceIndex: options.isFullControlReferenceIndex ?? false,
    isFullControlReferenceFamily: options.isFullControlReferenceFamily ?? false,
    isDeadlineDocument: options.isDeadlineDocument ?? false,
    definitions: options.definitions ?? [],
    importantRelatedTerms: options.importantRelatedTerms ?? [],
    sections: options.sections ?? [],
    themeParagraphs: options.themeParagraphs ?? [],
    indicators: options.indicators ?? [],
    ksiGroups: options.ksiGroups ?? [],
    controlCatalog: options.controlCatalog,
    controlFamilies: options.controlFamilies ?? [],
    controlCount: options.controlCount ?? 0,
    controlReferenceClasses: options.controlReferenceClasses ?? [],
    deadlineTables: options.deadlineTables ?? [],
    providerRulesDownload: options.providerRulesDownload,
    referenceIndexRows: options.referenceIndexRows ?? [],
    trigramRows: options.trigramRows ?? [],
    taggedDocumentSummaryRows: options.taggedDocumentSummaryRows ?? [],
    taggedDocumentSummaryStats: options.taggedDocumentSummaryStats,
  };
}

function configuredMappingAffectedParties(
  config: ToolConfig,
  mappingId: string,
): string[] {
  const mappings: Array<{
    id: string;
    source: { affects?: string[] };
  }> = [
    ...(config.generated.deadlineDocuments ?? []),
    ...(config.generated.taggedDocumentSummaries ?? []),
    ...(config.generated.referenceIndexDocuments ?? []),
    ...(config.generated.frrCollectionDocuments ?? []),
    ...config.generated.ruleDocuments,
  ];

  return (
    mappings.find((mapping) => mapping.id === mappingId)?.source.affects ?? []
  );
}

function pageDescription(artifact: BuildArtifact, rules: RulesDocument, config: ToolConfig): string {
  const { title, sourceDocument, mappingId, context } = artifact;
  const { baseline } = rules.info?.meta ?? {};
  const release = baseline && rules.info?.version ? ` (${baseline}.v${rules.info.version})` : "";
  const mapping = [
    ...config.generated.ruleDocuments,
    ...(config.generated.ksiDocuments ?? []),
    ...(config.generated.referenceIndexDocuments ?? []),
  ].find((item) => item.id === mappingId);
  const type = mapping?.source.providerProfile;
  const profile = type && mapping.source.classes?.length
    ? `${humanizeVersion(type)} Class ${mapping.source.classes.join(", ")}`
    : "";
  const audience = affectedPartyZensicalTags(configuredMappingAffectedParties(config, mappingId))
    .map((party) => party === "FedRAMP" ? party : party.toLowerCase()).join(" and ");
  const subject = sourceDocument ? `${title} (${sourceDocument})` : title;
  switch (artifact.documentType) {
    case "FRR":
      if (!sourceDocument && audience === "FedRAMP")
        return `Review FedRAMP’s responsibilities for certification, assessment, and oversight across the consolidated rulesets for 2026${release}.`;
      if (profile)
        return `Review ${subject} rules for cloud service providers seeking or maintaining FedRAMP ${profile} Certification${release}.`;
      if (audience)
        return `Find ${subject} rules for ${audience} in the FedRAMP Consolidated Rules for 2026${release}.`;
      return `Review the full ${subject} ruleset across FedRAMP certification types, classes, and stakeholders${release}.`;
    case "FRR_REFERENCE_INDEX":
      return profile
        ? `Download the FedRAMP ${profile} provider profile and browse the applicable rulesets for initial and ongoing certification${release}.`
        : context.description ?? title;
    case "FRD":
      return `Look up official terms, related concepts, and definitions used in the FedRAMP Consolidated Rules for 2026${release}.`;
    case "KSI":
      return profile
        ? `Find the ${title} for FedRAMP ${profile} providers and review how to measure and verify security outcomes${release}.`
        : `Browse the complete FedRAMP 20x ${title} by theme and compare expectations across certification classes${release}.`;
    case "CTL":
      return `Review ${title} for NIST SP 800-53 controls, including FedRAMP parameters and guidance by certification class${release}.`;
    case "CTL_REFERENCE": {
      const classes = context.controlReferenceClasses.length
        ? context.controlReferenceClasses
        : rules.info?.meta?.profiles?.rev5?.map((key) => key.toUpperCase()) ?? [];
      const scope = classes.length
        ? `${classes.length === 1 ? "Class" : "Classes"} ${new Intl.ListFormat("en").format(classes)}`
        : "all Rev5 classes";
      if (context.isFullControlReferenceIndex)
        return `Browse NIST SP 800-53 control families, FedRAMP Rev5 baselines, and implementation guidance for ${scope}${release}.`;
      return `Check ${title} controls, parameters, and FedRAMP Rev5 guidance for ${scope}${release}.`;
    }
    case "DEADLINES":
      return `Check FedRAMP ${title} for cloud providers, including initial certification, ongoing adoption, and grace periods by ruleset${release}.`;
    case "TRIGRAMS":
    case "FRR_TAGGED_SUMMARY":
      return `${(context.description ?? title).replace(/\.$/, "")}${release}.`;
  }
}

function renderedArtifactAffectedParties(artifact: BuildArtifact): string[] {
  return uniqueApplicabilityValues(
    artifact.context.sections.flatMap((section) => [
      ...section.applicabilityGroups
        .filter((group) => group.key === "affects")
        .flatMap((group) => group.values),
      ...section.requirements.flatMap((requirement) => requirement.affects),
    ]),
  );
}

function generatedArtifactAffectedParties(
  artifact: BuildArtifact,
  config: ToolConfig,
): string[] {
  const configuredAffectedParties = configuredMappingAffectedParties(
    config,
    artifact.mappingId,
  );
  if (configuredAffectedParties.length) {
    return configuredAffectedParties;
  }

  const renderedAffectedParties = renderedArtifactAffectedParties(artifact);
  if (renderedAffectedParties.length) {
    return renderedAffectedParties;
  }

  if (
    artifact.documentType === "FRD" ||
    artifact.documentType === "FRR_REFERENCE_INDEX"
  ) {
    return ["Agencies", "Providers", "Assessors", "Advisors", "FedRAMP"];
  }

  return [];
}

export function pictographSpan(
  config: ToolConfig,
  relativePath: string,
  source: GeneratedDocumentSource = "machine",
): string {
  const sourcePictograph = config.pictographs.source[source];
  const sourceTooltip = config.pictographs.tooltips[source];

  if (!sourcePictograph) {
    throw new Error(
      `Unsupported generated document pictograph source: ${source}`,
    );
  }

  if (!sourceTooltip) {
    throw new Error(`Missing generated document pictograph tooltip: ${source}`);
  }

  if (source === "machine") {
    const label = markdownAttributeValue(sourceTooltip);
    const sources = path.posix.relative(path.posix.dirname(relativePath), "sources/index.md");
    return `<span class="picto">[${sourcePictograph}](${sources}#agents){ .machine-source aria-label="${label}" }</span>`;
  }
  return `<span class="picto">${pictographWithTooltip(
    sourcePictograph,
    sourceTooltip,
  )}</span>`;
}

function pictographWithTooltip(pictograph: string, tooltip: string): string {
  const match = pictograph.match(/^(.*)\{\s*([^}]*?)\s*\}$/);
  if (!match?.[1] || !match[2]) {
    throw new Error(`Pictograph is missing Markdown attributes: ${pictograph}`);
  }

  return `${match[1]}{ ${match[2]} title="${markdownAttributeValue(tooltip)}" }`;
}

function markdownAttributeValue(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function isGeneratedDocumentSource(
  config: ToolConfig,
  value: string | undefined,
): value is GeneratedDocumentSource {
  return Boolean(value && value in config.pictographs.source);
}

function pictoFrontmatterValue(
  frontmatterLines: string[],
): { source?: string; status?: string } | null {
  const pictoIndex = frontmatterLines.findIndex(
    (line) => line.trim() === "picto:",
  );
  if (pictoIndex === -1) {
    return null;
  }

  const value: { source?: string; status?: string } = {};
  for (let index = pictoIndex + 1; index < frontmatterLines.length; index++) {
    const line = frontmatterLines[index];
    if (!line) {
      continue;
    }

    if (!line.startsWith(" ")) {
      break;
    }

    const sourceMatch = line.match(/^\s+source:\s*([A-Za-z0-9_-]+)\s*$/);
    const statusMatch = line.match(/^\s+status:\s*([A-Za-z0-9_-]+)\s*$/);

    if (sourceMatch?.[1]) {
      value.source = sourceMatch[1];
    }

    if (statusMatch?.[1]) {
      value.status = statusMatch[1];
    }
  }

  return value;
}

function frontmatterScalarValue(
  frontmatterLines: string[],
  key: "description" | "google_doc" | "purpose",
): string | undefined {
  const keyPattern = new RegExp(`^${key}:\\s*(.*)$`);
  const keyIndex = frontmatterLines.findIndex((line) => keyPattern.test(line));
  if (keyIndex === -1) {
    return undefined;
  }

  const value =
    frontmatterLines[keyIndex]?.match(keyPattern)?.[1]?.trim() ?? "";
  const blockScalarMatch = value.match(/^([>|])[-+]?$/);
  if (blockScalarMatch?.[1]) {
    const blockLines: string[] = [];
    for (let index = keyIndex + 1; index < frontmatterLines.length; index++) {
      const line = frontmatterLines[index];
      if (!line) {
        blockLines.push("");
        continue;
      }

      if (!line.startsWith(" ")) {
        break;
      }

      blockLines.push(line.trim());
    }

    const separator = blockScalarMatch[1] === ">" ? " " : "\n";
    return meaningfulFrontmatterValue(blockLines.join(separator));
  }

  return meaningfulFrontmatterValue(value);
}

function meaningfulFrontmatterValue(value: string): string | undefined {
  let normalized = value.trim();
  const quotedValue = normalized.match(/^(['"])(.*)\1$/);
  if (quotedValue?.[2] !== undefined) {
    normalized = quotedValue[2].trim();
  }

  return normalized ? normalized : undefined;
}

function renderContentPictographSpan(
  relativePath: string,
  contents: string,
  config: ToolConfig,
): string {
  const lines = contents.split(/\r?\n/);
  if (lines[0]?.trim() !== "---") {
    return contents;
  }

  const frontmatterEndIndex = lines.findIndex(
    (line, index) => index > 0 && line.trim() === "---",
  );
  if (frontmatterEndIndex === -1) {
    return contents;
  }

  const frontmatterLines = lines.slice(1, frontmatterEndIndex);
  const picto = pictoFrontmatterValue(frontmatterLines);
  if (!picto) {
    return contents;
  }

  if (!isGeneratedDocumentSource(config, picto.source)) {
    throw new Error(
      `content/${relativePath} has unsupported picto source: ${picto.source ?? "<missing>"}`,
    );
  }

  if (picto.status) {
    throw new Error(
      `content/${relativePath} uses removed picto.status frontmatter; declare only picto.source`,
    );
  }

  const bodyLines = lines.slice(frontmatterEndIndex + 1);
  while (bodyLines[0] === "") {
    bodyLines.shift();
  }

  if (/^<span class="picto">.+<\/span>\s*$/.test(bodyLines[0]?.trim() ?? "")) {
    bodyLines.shift();
    while (bodyLines[0] === "") {
      bodyLines.shift();
    }
  }

  return [
    ...lines.slice(0, frontmatterEndIndex + 1),
    "",
    pictographSpan(config, relativePath, picto.source),
    "",
    ...bodyLines,
  ].join("\n");
}

async function listMarkdownFiles(root: string): Promise<string[]> {
  let entries;
  try {
    entries = await readdir(root, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return [];
    }

    throw error;
  }

  const files = await Promise.all(
    entries.map(async (entry) => {
      const entryPath = path.join(root, entry.name);
      if (entry.isDirectory()) {
        const childFiles = await listMarkdownFiles(entryPath);
        return childFiles.map((childFile) => path.join(entry.name, childFile));
      }

      if (entry.isFile() && entry.name.endsWith(".md")) {
        return [entry.name];
      }

      return [];
    }),
  );

  return files.flat().map(toPosixPath);
}

async function renderContentPictographs(config: ToolConfig): Promise<void> {
  const srcPath = resolveToolPath(config.paths.src);
  const markdownPaths = await listMarkdownFiles(srcPath);

  for (const relativePath of markdownPaths) {
    const markdownPath = path.join(srcPath, relativePath);
    const contents = await readFile(markdownPath, "utf8");
    const rendered = renderContentPictographSpan(
      relativePath,
      contents,
      config,
    );

    if (rendered !== contents) {
      await writeIfChanged(markdownPath, rendered);
    }
  }
}

export function renderRuleDocumentOutput(
  mapping: RuleDocumentMappingConfig,
  documentKey?: string,
): string {
  const normalizedKey = documentKey?.toLowerCase() ?? "";

  if (mapping.output.includes("{FRR}")) {
    return mapping.output.replaceAll("{FRR}", normalizedKey);
  }

  if (mapping.output.includes("{document}")) {
    return mapping.output.replaceAll("{document}", normalizedKey);
  }

  if (mapping.outputMode === "documents") {
    return `${mapping.output.replace(/\/?$/, "/")}${normalizedKey}.md`;
  }

  return mapping.output;
}

function renderKsiDocumentOutput(
  mapping: KsiDocumentMappingConfig,
  theme: KsiThemeSource,
): string {
  const normalizedKey = theme.web_name.toLowerCase();

  if (mapping.output.includes("{KSI}")) {
    return mapping.output.replaceAll("{KSI}", normalizedKey);
  }

  if (mapping.output.includes("{theme}")) {
    return mapping.output.replaceAll("{theme}", normalizedKey);
  }

  return `${mapping.output.replace(/\/?$/, "/")}${normalizedKey}.md`;
}

function renderDeadlineDocumentOutput(
  mapping: DeadlineDocumentMappingConfig,
  version: Version,
): string {
  if (mapping.output.includes("{type}")) {
    return mapping.output.replaceAll("{type}", version);
  }

  if (mapping.output.includes("{version}")) {
    return mapping.output.replaceAll("{version}", version);
  }

  if (deadlineDocumentTypes(mapping).length === 1) {
    return mapping.output;
  }

  return `${mapping.output.replace(/\/?$/, "/")}${version}.md`;
}

function buildPreviewIndex(artifacts: BuildArtifact[]): string {
  const definitions = artifacts.find(
    (artifact) => artifact.relativePath === "definitions.md",
  );
  const twentyX = artifacts.filter(
    (artifact) =>
      artifact.documentType === "FRR" &&
      artifact.relativePath.startsWith("20x/"),
  );
  const rev5 = artifacts.filter(
    (artifact) =>
      artifact.documentType === "FRR" &&
      artifact.relativePath.startsWith("rev5/"),
  );
  const ksi = artifacts.filter((artifact) => artifact.documentType === "KSI");

  const lines = [
    "# FedRAMP Rules Preview",
    "",
    "This page is generated only for quick previewing of markdown files as the Consolidated Rules are edited, it is NOT a final format or structure and only shows rules generated from JSON source.",
    "",
    "Use the sidebar to browse everything under `output/`, or jump in here:",
    "",
  ];

  if (definitions) {
    lines.push("- [Definitions](definitions/)", "");
  }

  if (twentyX.length) {
    lines.push("## 20x", "");
    for (const artifact of twentyX) {
      lines.push(`- [${artifact.title}](${artifact.relativePath})`);
    }
    lines.push("");
  }

  if (rev5.length) {
    lines.push("## Rev5", "");
    for (const artifact of rev5) {
      lines.push(`- [${artifact.title}](${artifact.relativePath})`);
    }
    lines.push("");
  }

  if (ksi.length) {
    lines.push("## Key Security Indicators", "");
    for (const artifact of ksi) {
      lines.push(`- [${artifact.title}](${artifact.relativePath})`);
    }
    lines.push("");
  }

  return `${lines.join("\n").trim()}\n`;
}

async function loadTemplate(
  templatePath: string,
  partialsDir: string,
): Promise<(context: DocumentViewModel) => string> {
  const engine = Handlebars.create();
  const partialFiles = (await readdir(partialsDir)).filter((fileName) =>
    fileName.endsWith(".hbs"),
  );

  for (const partialFile of partialFiles) {
    const partialName = path.basename(partialFile, ".hbs");
    const partialSource = await readFile(
      path.join(partialsDir, partialFile),
      "utf8",
    );
    engine.registerPartial(partialName, partialSource);
  }

  const templateSource = await readFile(templatePath, "utf8");
  return engine.compile(templateSource, {
    noEscape: true,
  });
}

export async function loadRules(
  config: ToolConfig = DEFAULT_CONFIG,
): Promise<RulesDocument> {
  const source = await readFile(
    resolveToolPath(config.paths.rulesFile),
    "utf8",
  );
  return JSON.parse(source) as RulesDocument;
}

function collectDefinitionDocumentArtifact(
  rules: RulesDocument,
  config: ToolConfig,
  mapping: DefinitionDocumentMappingConfig,
): BuildArtifact | null {
  if (mapping.source.collection !== "FRD") {
    throw new Error(
      `Unsupported source collection: ${mapping.source.collection}`,
    );
  }

  const definitionEntries = configuredDefinitionEntries(rules.FRD, mapping);
  const definitions = buildDefinitionViewModelsFromEntries(definitionEntries);
  const importantRelatedTerms =
    buildImportantRelatedTermViewModelsFromEntries(definitionEntries);

  if (!definitions.length && mapping.emptyBehavior === "skip") {
    return null;
  }

  const relativePath = normalizeGeneratedPath(mapping.output);
  const title = mapping.title ?? rules.FRD.info.name;
  const effectiveEntries =
    mapping.includeEffectiveDates === false
      ? []
      : toEffectiveEntries(rules.FRD.info, definitionDocumentTypes(mapping));

  return {
    relativePath,
    outputPath: resolveGeneratedOutputPath(config, relativePath),
    templatePath: resolveToolPath(mapping.template ?? config.paths.template),
    mappingId: mapping.id,
    title,
    documentType: "FRD",
    context: buildDocumentContext(title, {
      introduction: mapping.introduction,
      pictoSpan: pictographSpan(config, relativePath),
      tags: versionTags(definitionDocumentTypes(mapping)),
      purposeParagraphs: splitParagraphs(rules.FRD.info.purpose),
      effectiveEntries,
      isDefinitionDocument: true,
      definitions,
      importantRelatedTerms,
    }),
  };
}

function collectLegacyDefinitionsArtifact(
  rules: RulesDocument,
  config: ToolConfig,
): BuildArtifact | null {
  const mapping = config.generated.definitions;
  if (!mapping?.enabled) {
    return null;
  }

  return collectDefinitionDocumentArtifact(rules, config, {
    id: "definitions",
    introduction: mapping.introduction,
    title: mapping.title,
    output: mapping.output,
    template: mapping.template,
    source: {
      collection: "FRD",
      types: ["20x", "rev5"],
      includeAll: true,
      allPosition: "first",
    },
  });
}

function collectDefinitionDocumentArtifacts(
  rules: RulesDocument,
  config: ToolConfig,
): BuildArtifact[] {
  const mappings = config.generated.definitionDocuments;
  if (mappings?.length) {
    return mappings
      .map((mapping) =>
        collectDefinitionDocumentArtifact(rules, config, mapping),
      )
      .filter((artifact): artifact is BuildArtifact => artifact !== null);
  }

  const legacyArtifact = collectLegacyDefinitionsArtifact(rules, config);
  return legacyArtifact ? [legacyArtifact] : [];
}

function sourceKsiThemeKeys(
  rules: RulesDocument,
  mapping: KsiDocumentMappingConfig,
): string[] {
  const { theme, themes } = mapping.source;

  if (themes === "ALL") {
    return Object.keys(rules.KSI);
  }

  if (Array.isArray(themes)) {
    if (!themes.length) {
      throw new Error(
        `KSI document mapping "${mapping.id}" must specify at least one source theme.`,
      );
    }

    return themes;
  }

  if (theme) {
    return [theme];
  }

  throw new Error(
    `KSI document mapping "${mapping.id}" must specify source.theme, source.themes, or source.themes: "ALL".`,
  );
}

interface SourceKsiTheme {
  key: string;
  theme: KsiThemeSource;
}

function sourceKsiThemes(
  rules: RulesDocument,
  mapping: KsiDocumentMappingConfig,
): SourceKsiTheme[] {
  return sourceKsiThemeKeys(rules, mapping).map((themeKey) => {
    const theme = rules.KSI[themeKey];
    if (!theme) {
      throw new Error(`Unknown KSI theme: ${themeKey}`);
    }

    return {
      key: themeKey,
      theme,
    };
  });
}

function ksiDocumentOutputMode(
  mapping: KsiDocumentMappingConfig,
): KsiDocumentOutputMode {
  return mapping.outputMode ?? "themes";
}

function indicatorMatchesKsiMapping(
  indicatorId: string,
  indicator: RequirementEntrySource,
  mapping: KsiDocumentMappingConfig,
  relatedIndicatorIds: ReadonlySet<string> | undefined,
): boolean {
  if (relatedIndicatorIds && !relatedIndicatorIds.has(indicatorId)) {
    return false;
  }

  return true;
}

function buildKsiIndicatorViewModels(
  theme: KsiThemeSource,
  mapping: KsiDocumentMappingConfig,
  doNotLinkTerms: DoNotLinkTermIndex,
  relatedIndicatorIds: ReadonlySet<string> | undefined,
  controlLinkContext: ControlLinkContext,
): RequirementViewModel[] {
  const classes = mappingClasses(mapping);
  const displayedClasses = classes.length ? classes : ["A", "B", "C"];
  return Object.entries(theme.indicators ?? {})
    .filter(([id, indicator]) =>
      indicatorMatchesKsiMapping(id, indicator, mapping, relatedIndicatorIds),
    )
    .map(([id, indicator]) => {
      const classForces = displayedClasses.map((className) => {
        const force = mapping.source.providerProfile ? indicator.force : resolveClassContent(indicator, className).force;
        if (force !== "MUST" && force !== "MAY") {
          throw new Error(
            `${id}: unsupported or missing effective force for Class ${className}: ${force}`,
          );
        }
        return { className, force };
      });
      return {
        ...buildRequirementViewModel(
          id,
          indicator,
          mapping.definitionsHref ?? "definitions/",
          "",
          doNotLinkTerms,
          undefined,
          displayedClasses,
          controlLinkContext,
          false,
        ),
        classForces,
        hideForceMetadata: displayedClasses.length === 1,
        ksiRequired: classForces.some(({ force }) => force === "MUST"),
      };
    });
}

function buildKsiGroups(sections: SectionViewModel[]): KsiGroupViewModel[] {
  const seenAnchors = new Set<string>();
  return [true, false]
    .map((required) => ({
      title: required
        ? "Required Key Security Indicators"
        : "Optional Key Security Indicators",
      sections: sections.flatMap((section) => {
        const requirements = section.requirements.filter(
          (entry) => entry.ksiRequired === required,
        );
        if (!requirements.length) return [];
        // Keep the original theme anchor on its first appearance for incoming links.
        const anchorId = seenAnchors.has(section.anchorId)
          ? `${section.anchorId}-optional`
          : section.anchorId;
        seenAnchors.add(section.anchorId);
        return [
          {
            ...section,
            anchorId,
            anchorAttribute: `{ #${anchorId} }`,
            requirements,
          },
        ];
      }),
    }))
    .filter((group) => group.sections.length);
}

function buildKsiThemeSectionViewModel(
  key: string,
  theme: KsiThemeSource,
  mapping: KsiDocumentMappingConfig,
  doNotLinkTerms: DoNotLinkTermIndex,
  relatedIndicatorIds: ReadonlySet<string> | undefined,
  controlLinkContext: ControlLinkContext,
): SectionViewModel | null {
  const indicators = buildKsiIndicatorViewModels(
    theme,
    mapping,
    doNotLinkTerms,
    relatedIndicatorIds,
    controlLinkContext,
  );

  if (
    !indicators.length &&
    (mapping.emptyBehavior === "skip" || relatedIndicatorIds)
  ) {
    return null;
  }

  return {
    title: theme.name,
    anchorId: sectionAnchorId(theme.short_name ?? theme.id ?? key, theme.name),
    anchorAttribute: sectionAnchorAttribute(
      theme.short_name ?? theme.id ?? key,
      theme.name,
    ),
    isSubsetSection: false,
    descriptionParagraphs: splitParagraphs(theme.theme),
    applicabilityGroups: [],
    requirements: indicators,
  };
}

function collectSingleKsiDocumentArtifact(
  rules: RulesDocument,
  config: ToolConfig,
  mapping: KsiDocumentMappingConfig,
  doNotLinkTerms: DoNotLinkTermIndex,
  ruleIndex: RuleIndex,
  ksiIndex: KsiIndex,
  controlReferenceIndex: ControlReferenceIndex,
): BuildArtifact | null {
  if (mapping.source.collection !== "KSI") {
    throw new Error(
      `Unsupported source collection: ${mapping.source.collection}`,
    );
  }

  const relatedIndicatorIds = relatedKsiIndicatorIdsForKsiMapping(
    rules,
    config,
    ruleIndex,
    ksiIndex,
    mapping,
  );
  const relativePath = normalizeGeneratedPath(mapping.output);
  const controlLinkContext = {
    currentRelativePath: relativePath,
    controlReferenceIndex,
  };
  const sections = sourceKsiThemes(rules, mapping)
    .map(({ key, theme }) =>
      buildKsiThemeSectionViewModel(
        key,
        theme,
        mapping,
        doNotLinkTerms,
        relatedIndicatorIds,
        controlLinkContext,
      ),
    )
    .filter((section): section is SectionViewModel => section !== null);

  if (
    !sections.length &&
    (mapping.emptyBehavior === "skip" || relatedIndicatorIds)
  ) {
    return null;
  }

  const title = mapping.title ?? "Key Security Indicators";

  return {
    relativePath,
    outputPath: resolveGeneratedOutputPath(config, relativePath),
    templatePath: resolveToolPath(mapping.template ?? config.paths.template),
    mappingId: mapping.id,
    title,
    documentType: "KSI",
    context: buildDocumentContext(title, {
      introduction: mapping.introduction,
      pictoSpan: pictographSpan(config, relativePath),
      tags: versionTags(["20x"]),
      isKsiDocument: true,
      sections,
      ksiGroups: buildKsiGroups(sections),
    }),
  };
}

function collectThemeKsiDocumentArtifacts(
  rules: RulesDocument,
  config: ToolConfig,
  mapping: KsiDocumentMappingConfig,
  doNotLinkTerms: DoNotLinkTermIndex,
  ruleIndex: RuleIndex,
  ksiIndex: KsiIndex,
  controlReferenceIndex: ControlReferenceIndex,
): BuildArtifact[] {
  if (mapping.source.collection !== "KSI") {
    throw new Error(
      `Unsupported source collection: ${mapping.source.collection}`,
    );
  }

  const relatedIndicatorIds = relatedKsiIndicatorIdsForKsiMapping(
    rules,
    config,
    ruleIndex,
    ksiIndex,
    mapping,
  );

  return sourceKsiThemes(rules, mapping)
    .map(({ key, theme }): BuildArtifact | null => {
      const relativePath = normalizeGeneratedPath(
        renderKsiDocumentOutput(mapping, theme),
      );
      const indicators = buildKsiIndicatorViewModels(
        theme,
        mapping,
        doNotLinkTerms,
        relatedIndicatorIds,
        {
          currentRelativePath: relativePath,
          controlReferenceIndex,
        },
      );

      if (
        !indicators.length &&
        (mapping.emptyBehavior === "skip" || relatedIndicatorIds)
      ) {
        return null;
      }

      const title = mapping.title ?? theme.name;

      return {
        relativePath,
        outputPath: resolveGeneratedOutputPath(config, relativePath),
        templatePath: resolveToolPath(
          mapping.template ?? config.paths.template,
        ),
        mappingId: mapping.id,
        sourceDocument: key,
        title,
        documentType: "KSI",
        context: buildDocumentContext(title, {
          introduction: mapping.introduction,
          pictoSpan: pictographSpan(config, relativePath),
          tags: versionTags(["20x"]),
          isKsiDocument: true,
          indicators,
          ksiGroups: buildKsiGroups([
            {
              title: theme.name,
              anchorId: sectionAnchorId(
                theme.short_name ?? theme.id ?? key,
                theme.name,
              ),
              anchorAttribute: sectionAnchorAttribute(
                theme.short_name ?? theme.id ?? key,
                theme.name,
              ),
              isSubsetSection: false,
              descriptionParagraphs: splitParagraphs(theme.theme),
              applicabilityGroups: [],
              requirements: indicators,
            },
          ]),
        }),
      };
    })
    .filter((artifact): artifact is BuildArtifact => artifact !== null);
}

function collectKsiDocumentArtifacts(
  rules: RulesDocument,
  config: ToolConfig,
  mapping: KsiDocumentMappingConfig,
  doNotLinkTerms: DoNotLinkTermIndex,
  ruleIndex: RuleIndex,
  ksiIndex: KsiIndex,
  controlReferenceIndex: ControlReferenceIndex,
): BuildArtifact[] {
  if (ksiDocumentOutputMode(mapping) === "single") {
    const artifact = collectSingleKsiDocumentArtifact(
      rules,
      config,
      mapping,
      doNotLinkTerms,
      ruleIndex,
      ksiIndex,
      controlReferenceIndex,
    );
    return artifact ? [artifact] : [];
  }

  return collectThemeKsiDocumentArtifacts(
    rules,
    config,
    mapping,
    doNotLinkTerms,
    ruleIndex,
    ksiIndex,
    controlReferenceIndex,
  );
}

function collectConfiguredKsiDocumentArtifacts(
  rulesFor: MappingRules,
  config: ToolConfig,
  doNotLinkTerms: DoNotLinkTermIndex,
  ruleIndex: RuleIndex,
  ksiIndex: KsiIndex,
  controlReferenceIndex: ControlReferenceIndex,
): BuildArtifact[] {
  return (config.generated.ksiDocuments ?? []).flatMap((mapping) =>
    collectKsiDocumentArtifacts(
      rulesFor(mapping),
      config,
      mapping,
      doNotLinkTerms,
      ruleIndex,
      ksiIndex,
      controlReferenceIndex,
    ),
  );
}

function sourceControlFamilyKeys(
  rules: RulesDocument,
  mapping: ControlDocumentMappingConfig,
): string[] {
  if (mapping.source.collection !== "CTL") {
    throw new Error(
      `Unsupported source collection: ${mapping.source.collection}`,
    );
  }

  const selectedFamilies = mapping.source.families;
  if (selectedFamilies === "ALL") {
    return Object.keys(rules.CTL);
  }

  if (!selectedFamilies.length) {
    throw new Error(
      `Control document mapping "${mapping.id}" must select at least one control family.`,
    );
  }

  return selectedFamilies.map((family) => family.toUpperCase());
}

function controlDocumentOutputMode(
  mapping: ControlDocumentMappingConfig,
): ControlDocumentOutputMode {
  return mapping.outputMode ?? "single";
}

function renderControlFamilyDocumentOutput(
  mapping: ControlDocumentMappingConfig,
  family: ControlFamilyViewModel,
): string {
  const normalizedKey = slugifyHeading(family.title);

  if (mapping.output.includes("{CTL}")) {
    return mapping.output.replaceAll("{CTL}", normalizedKey);
  }

  if (mapping.output.includes("{family}")) {
    return mapping.output.replaceAll("{family}", normalizedKey);
  }

  return `${mapping.output.replace(/\/?$/, "/")}${normalizedKey}.md`;
}

function formatCatalogDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }

  return new Intl.DateTimeFormat("en-US", {
    dateStyle: "long",
    timeZone: "UTC",
  }).format(date);
}

function controlCatalogMetadataViewModel(
  metadata: OscalCatalogMetadata,
): ControlCatalogMetadataViewModel {
  return {
    title: metadata.title,
    version: metadata.version,
    oscalVersion: metadata.oscalVersion,
    lastModified: formatCatalogDate(metadata.lastModified),
  };
}

function fullControlReferenceMapping(
  config: ToolConfig,
): FullControlReferenceDocumentMappingConfig | undefined {
  const mappings = (
    config.generated.fullControlReferenceDocuments ?? []
  ).filter((mapping) => !mapping.source.classes?.length);
  if (mappings.length > 1) {
    throw new Error(
      `At most one unfiltered generated.fullControlReferenceDocuments mapping may supply control links; found ${mappings.length}.`,
    );
  }

  return mappings[0];
}

function selectedFullControlFamilyIds(
  mapping: FullControlReferenceDocumentMappingConfig,
  catalog: OscalCatalog,
): string[] {
  if (mapping.source.collection !== "OSCAL") {
    throw new Error(
      `Unsupported source collection: ${mapping.source.collection}`,
    );
  }

  if (mapping.source.families === "ALL") {
    return Array.from(catalog.families.keys());
  }

  if (!mapping.source.families.length) {
    throw new Error(
      `Full control reference mapping "${mapping.id}" must select at least one control family.`,
    );
  }

  return mapping.source.families.map((familyId) => familyId.toUpperCase());
}

function fullControlReferenceIndexPath(
  mapping: FullControlReferenceDocumentMappingConfig,
): string {
  return normalizeGeneratedPath(path.posix.join(mapping.output, "index.md"));
}

function fullControlReferenceFamilyPath(
  mapping: FullControlReferenceDocumentMappingConfig,
  familyTitle: string,
): string {
  return normalizeGeneratedPath(
    path.posix.join(mapping.output, `${slugifyHeading(familyTitle)}.md`),
  );
}

function buildControlReferenceIndex(
  config: ToolConfig,
  catalog: OscalCatalog,
): ControlReferenceIndex {
  const mapping = fullControlReferenceMapping(config);
  const index = new Map<string, ControlReferenceTarget>();
  if (!mapping) {
    return index;
  }

  for (const familyId of selectedFullControlFamilyIds(mapping, catalog)) {
    const family = catalog.families.get(familyId);
    if (!family) {
      throw new Error(
        `Full control reference mapping "${mapping.id}" references unknown OSCAL family "${familyId}".`,
      );
    }

    const relativePath = fullControlReferenceFamilyPath(mapping, family.title);
    for (const control of family.controls.values()) {
      if (control.status === "withdrawn") {
        continue;
      }

      index.set(control.id, {
        relativePath,
        anchorId: controlAnchorId(control.id),
        displayId: displayOscalControlId(control.id),
      });
    }
  }

  return index;
}

function controlClassTitle(className: string): string {
  return `Class ${className.toUpperCase()}`;
}

function classSortOrder(className: string): number {
  const index = ["a", "b", "c", "d"].indexOf(className.toLowerCase());
  return index === -1 ? Number.MAX_SAFE_INTEGER : index;
}

function linkifyBareUrls(value: string): string {
  return value.replace(/https?:\/\/[^\s<]+/g, (match) => {
    const trailingPunctuation = match.match(/[.,;:]+$/)?.[0] ?? "";
    const url = trailingPunctuation
      ? match.slice(0, -trailingPunctuation.length)
      : match;
    return `[${url}](${url})${trailingPunctuation}`;
  });
}

function buildControlGuidanceViewModel(
  data: ControlClassDataSource,
  catalog: OscalCatalog,
  control: OscalControl,
): ControlGuidanceViewModel {
  const parameters = (data.parameters ?? []).map(
    ({ parameterId, value }): ControlParameterViewModel => {
      const parameter = catalog.parameters.get(parameterId);
      if (!parameter) {
        throw new Error(
          `FedRAMP control ${control.id} references OSCAL parameter "${parameterId}", but that parameter does not exist in the local catalog.`,
        );
      }

      return {
        id: parameterId,
        label: parameter.label,
        value,
      };
    },
  );
  const guidance = (data.guidance ?? []).map(linkifyBareUrls);

  return {
    guidance,
    parameters,
    isEmpty: guidance.length === 0 && parameters.length === 0,
  };
}

function controlReferenceClasses(
  mapping: FullControlReferenceDocumentMappingConfig,
): string[] {
  const classes = [
    ...new Set((mapping.source.classes ?? []).map((c) => c.toUpperCase())),
  ];
  if (classes.some((c) => !["B", "C", "D"].includes(c))) {
    throw new Error(
      `Control reference mapping "${mapping.id}" must select only Rev5 Classes B, C, or D.`,
    );
  }
  return classes;
}

function controlClassMetadata(
  source: ControlEntrySource,
  selectedClasses: string[] = [],
): Pick<ControlViewModel, "baselineClasses" | "annualAssessmentClasses"> {
  const baselineClasses: string[] = [];
  const annualAssessmentClasses: string[] = [];
  if (!source.varies_by_class && !source.assess_yearly_by_class)
    return { baselineClasses, annualAssessmentClasses };
  for (const key of ["b", "c", "d"]) {
    if (selectedClasses.length && !selectedClasses.includes(key.toUpperCase())) continue;
    const force = source.varies_by_class?.[key]?.force;
    const annual = source.assess_yearly_by_class?.[key];
    if ((force !== "MUST" && force !== "MAY") || typeof annual !== "boolean") {
      throw new Error(
        `CTL Class ${key.toUpperCase()} requires an explicit force and annual-assessment flag.`,
      );
    }
    if (force === "MUST") baselineClasses.push(controlClassTitle(key));
    if (annual) annualAssessmentClasses.push(controlClassTitle(key));
  }
  return { baselineClasses, annualAssessmentClasses };
}

function buildControlViewModel(
  controlId: string,
  source: ControlEntrySource,
  catalog: OscalCatalog,
): ControlViewModel {
  const control = catalog.controls.get(controlId);
  if (!control) {
    throw new Error(
      `FedRAMP CTL entry "${controlId}" does not exist in the local NIST OSCAL catalog.`,
    );
  }

  if (!control.statementLines.length) {
    throw new Error(
      `NIST OSCAL control "${controlId}" does not contain a control statement.`,
    );
  }

  const classVariants = Object.entries(source.varies_by_class ?? {})
    .sort(
      ([left], [right]) =>
        classSortOrder(left) - classSortOrder(right) ||
        left.localeCompare(right),
    )
    .map(([className, data]) => ({
      title: controlClassTitle(className),
      ...buildControlGuidanceViewModel(data, catalog, control),
    }))
    .filter((variant) => !variant.isEmpty);
  const commonGuidance = buildControlGuidanceViewModel(
    source,
    catalog,
    control,
  );

  return {
    ...controlClassMetadata(source),
    changelog: toChangeLog(source.updated),
    id: controlId,
    officialId: control.officialId,
    displayId: displayOscalControlId(control.id),
    title: control.title,
    anchorId: slugifyHeading(`${controlId}-${control.title}`),
    statementLines: control.statementLines,
    externalUrl: myctrlControlUrl(control.id),
    commonGuidance: !commonGuidance.isEmpty ? commonGuidance : undefined,
    classVariants,
    hasFedrampContent: !commonGuidance.isEmpty || classVariants.length > 0,
  };
}

function buildControlFamilyViewModels(
  rules: RulesDocument,
  mapping: ControlDocumentMappingConfig,
  catalog: OscalCatalog,
): ControlFamilyViewModel[] {
  return sourceControlFamilyKeys(rules, mapping).map((familyId) => {
    const controls = rules.CTL[familyId];
    if (!controls) {
      throw new Error(
        `Control document mapping "${mapping.id}" references unknown CTL family "${familyId}".`,
      );
    }

    const catalogFamily = catalog.families.get(familyId);
    if (!catalogFamily) {
      throw new Error(
        `FedRAMP CTL family "${familyId}" does not exist in the local NIST OSCAL catalog.`,
      );
    }

    return {
      id: familyId,
      title: catalogFamily.title,
      anchorId: slugifyHeading(`${catalogFamily.title}-${familyId}`),
      controls: Object.entries(controls)
        .map(([controlId, source]) =>
          buildControlViewModel(controlId, source, catalog),
        )
        .sort((left, right) =>
          left.id.localeCompare(right.id, "en", { numeric: true }),
        ),
      controlCount: Object.keys(controls).length,
    };
  });
}

function buildFullControlViewModel(
  control: OscalControl,
  source: ControlEntrySource,
  catalog: OscalCatalog,
  selectedClasses: string[] = [],
): ControlViewModel {
  const classVariants = Object.entries(source.varies_by_class ?? {})
    .filter(
      ([key]) =>
        !selectedClasses.length || selectedClasses.includes(key.toUpperCase()),
    )
    .sort(
      ([left], [right]) =>
        classSortOrder(left) - classSortOrder(right) ||
        left.localeCompare(right),
    )
    .map(([className, data]) => ({
      title: controlClassTitle(className),
      ...buildControlGuidanceViewModel(data, catalog, control),
    }))
    .filter((variant) => !variant.isEmpty);
  const commonGuidance = buildControlGuidanceViewModel(
    source,
    catalog,
    control,
  );

  return {
    ...controlClassMetadata(source, selectedClasses),
    changelog: toChangeLog(source.updated),
    id: control.id,
    officialId: control.officialId,
    displayId: displayOscalControlId(control.id),
    title: control.title,
    anchorId: controlAnchorId(control.id),
    statementLines: control.statementLines,
    externalUrl: myctrlControlUrl(control.id),
    commonGuidance: !commonGuidance.isEmpty ? commonGuidance : undefined,
    classVariants,
    hasFedrampContent: !commonGuidance.isEmpty || classVariants.length > 0,
  };
}

function buildFullControlFamilyViewModels(
  rules: RulesDocument,
  mapping: FullControlReferenceDocumentMappingConfig,
  catalog: OscalCatalog,
): ControlFamilyViewModel[] {
  const classes = controlReferenceClasses(mapping);

  const families = mapping.source.providerProfile
    ? Object.keys(rules.CTL)
    : selectedFullControlFamilyIds(mapping, catalog);
  return families
    .map((familyId) => {
      const family = catalog.families.get(familyId);
      if (!family) {
        throw new Error(
          `Full control reference mapping "${mapping.id}" references unknown OSCAL family "${familyId}".`,
        );
      }

      const relativePath = fullControlReferenceFamilyPath(
        mapping,
        family.title,
      );
      const fedrampControls = rules.CTL[familyId] ?? {};
      const selectedControls = mapping.source.providerProfile
        ? Object.keys(fedrampControls).map((id) => {
            const control = family.controls.get(id);
            if (!control) throw new Error(`Missing OSCAL control ${familyId}/${id} for ${mapping.id}`);
            return control;
          })
        : Array.from(family.controls.values()).filter((control) =>
            control.status !== "withdrawn" && (!classes.length || classes.some(
              (c) => fedrampControls[control.id]?.varies_by_class?.[c.toLowerCase()]?.force === "MUST",
            )),
          );
      const controls = selectedControls
        .map((control) =>
          buildFullControlViewModel(
            control,
            fedrampControls[control.id] ?? {},
            catalog,
            classes,
          ),
        );

      return {
        id: family.id,
        title: family.title,
        anchorId: slugifyHeading(`${family.title}-${family.id}`),
        href: relativePath,
        controlCount: controls.length,
        controls,
      };
    })
    .filter((family) => !classes.length || family.controls.length > 0);
}

function collectFullControlReferenceArtifacts(
  rulesFor: MappingRules,
  config: ToolConfig,
  catalog: OscalCatalog,
): BuildArtifact[] {
  return (config.generated.fullControlReferenceDocuments ?? []).flatMap(
    (mapping) => {
      const families = buildFullControlFamilyViewModels(
        rulesFor(mapping),
        mapping,
        catalog,
      );
      const indexRelativePath = fullControlReferenceIndexPath(mapping);
      const indexFamilies = families.map((family) => ({
        ...family,
        href: relativeGeneratedHref(indexRelativePath, family.href ?? ""),
        controls: [],
      }));
      const controlCount = families.reduce(
        (count, family) => count + family.controlCount,
        0,
      );
      const indexArtifact: BuildArtifact = {
        relativePath: indexRelativePath,
        outputPath: resolveGeneratedOutputPath(config, indexRelativePath),
        templatePath: resolveToolPath(
          mapping.indexTemplate ??
            "templates/full-rev5-control-reference-index.hbs",
        ),
        mappingId: mapping.id,
        title: mapping.title,
        documentType: "CTL_REFERENCE",
        context: buildDocumentContext(mapping.title, {
          introduction: mapping.introduction,
          pictoSpan: pictographSpan(config, indexRelativePath),
          tags: versionTags(["rev5"]),
          isControlDocument: true,
          isFullControlReferenceIndex: true,
          controlReferenceClasses: controlReferenceClasses(mapping),
          controlCatalog: controlCatalogMetadataViewModel(catalog.metadata),
          controlFamilies: indexFamilies,
          controlCount,
        }),
      };
      const familyArtifacts = families.map((family): BuildArtifact => {
        const relativePath = family.href;
        if (!relativePath) {
          throw new Error(
            `Full control reference family "${family.id}" is missing an output path.`,
          );
        }

        const title = `${family.title} (${family.id})`;
        return {
          relativePath,
          outputPath: resolveGeneratedOutputPath(config, relativePath),
          templatePath: resolveToolPath(
            mapping.familyTemplate ??
              "templates/full-rev5-control-reference-family.hbs",
          ),
          mappingId: mapping.id,
          sourceDocument: family.id,
          title,
          documentType: "CTL_REFERENCE",
          context: buildDocumentContext(title, {
            introduction: mapping.introduction,
            pictoSpan: pictographSpan(config, relativePath),
            tags: versionTags(["rev5"]),
            isControlDocument: true,
            isControlFamilyDocument: true,
            isFullControlReferenceFamily: true,
            controlReferenceClasses: controlReferenceClasses(mapping),
            controlCatalog: controlCatalogMetadataViewModel(catalog.metadata),
            controlFamilies: [family],
            controlCount: family.controlCount,
          }),
        };
      });

      return [indexArtifact, ...familyArtifacts];
    },
  );
}

function collectSingleControlDocumentArtifact(
  rules: RulesDocument,
  config: ToolConfig,
  mapping: ControlDocumentMappingConfig,
  catalog: OscalCatalog,
): BuildArtifact | null {
  const controlFamilies = buildControlFamilyViewModels(rules, mapping, catalog);
  if (!controlFamilies.length && mapping.emptyBehavior === "skip") {
    return null;
  }

  const relativePath = normalizeGeneratedPath(mapping.output);
  const title = mapping.title ?? "Rev5 Control Guidance";

  return {
    relativePath,
    outputPath: resolveGeneratedOutputPath(config, relativePath),
    templatePath: resolveToolPath(
      mapping.template ?? "templates/rev5-controls.hbs",
    ),
    mappingId: mapping.id,
    title,
    documentType: "CTL",
    context: buildDocumentContext(title, {
      introduction: mapping.introduction,
      pictoSpan: pictographSpan(config, relativePath),
      tags: versionTags(["rev5"]),
      isControlDocument: true,
      controlCatalog: controlCatalogMetadataViewModel(catalog.metadata),
      controlFamilies,
    }),
  };
}

function collectFamilyControlDocumentArtifacts(
  rules: RulesDocument,
  config: ToolConfig,
  mapping: ControlDocumentMappingConfig,
  catalog: OscalCatalog,
): BuildArtifact[] {
  return buildControlFamilyViewModels(rules, mapping, catalog).map((family) => {
    const relativePath = normalizeGeneratedPath(
      renderControlFamilyDocumentOutput(mapping, family),
    );
    const title = mapping.title ?? family.title;

    return {
      relativePath,
      outputPath: resolveGeneratedOutputPath(config, relativePath),
      templatePath: resolveToolPath(
        mapping.template ?? "templates/rev5-controls.hbs",
      ),
      mappingId: mapping.id,
      sourceDocument: family.id,
      title,
      documentType: "CTL",
      context: buildDocumentContext(title, {
        introduction: mapping.introduction,
        pictoSpan: pictographSpan(config, relativePath),
        tags: versionTags(["rev5"]),
        isControlDocument: true,
        isControlFamilyDocument: true,
        controlCatalog: controlCatalogMetadataViewModel(catalog.metadata),
        controlFamilies: [family],
      }),
    };
  });
}

function configuredOscalCatalog(config: ToolConfig): OscalCatalog {
  const source = readFileSync(
    resolveToolPath(config.paths.oscalCatalogFile),
    "utf8",
  );
  return parseOscalCatalog(source);
}

function collectConfiguredControlDocumentArtifacts(
  rules: RulesDocument,
  config: ToolConfig,
  catalog: OscalCatalog,
): BuildArtifact[] {
  const mappings = config.generated.controlDocuments ?? [];
  if (!mappings.length) {
    return [];
  }

  return mappings.flatMap((mapping) => {
    if (controlDocumentOutputMode(mapping) === "families") {
      return collectFamilyControlDocumentArtifacts(
        rules,
        config,
        mapping,
        catalog,
      );
    }

    const artifact = collectSingleControlDocumentArtifact(
      rules,
      config,
      mapping,
      catalog,
    );
    return artifact ? [artifact] : [];
  });
}

function collectDeadlineDocumentArtifactsForMapping(
  rules: RulesDocument,
  config: ToolConfig,
  mapping: DeadlineDocumentMappingConfig,
): BuildArtifact[] {
  if (mapping.source.collection !== "FRR") {
    throw new Error(
      `Unsupported source collection: ${mapping.source.collection}`,
    );
  }

  const sourceDocumentEntries = sourceDeadlineDocuments(rules, mapping);
  const documents = sourceDocumentEntries.map((entry) => entry.document);
  if (!documents.length) {
    return [];
  }

  return deadlineDocumentTypes(mapping)
    .map((version): BuildArtifact | null => {
      const relativePath = normalizeGeneratedPath(
        renderDeadlineDocumentOutput(mapping, version),
      );
      const deadlineTables = buildDeadlineTables(
        sourceDocumentEntries,
        version,
        relativePath,
        rules,
        config,
        mapping,
      );
      if (!deadlineTables.length) {
        return null;
      }

      const title = `${humanizeVersion(version)} Deadlines`;

      return {
        relativePath,
        outputPath: resolveGeneratedOutputPath(config, relativePath),
        templatePath: resolveToolPath(
          mapping.template ?? config.paths.template,
        ),
        mappingId: mapping.id,
        title,
        documentType: "DEADLINES",
        context: buildDocumentContext(title, {
          introduction: mapping.introduction,
          pictoSpan: pictographSpan(config, relativePath),
          tags: versionTags([version]),
          isDeadlineDocument: true,
          deadlineTables,
        }),
      };
    })
    .filter((artifact): artifact is BuildArtifact => artifact !== null);
}

function collectDeadlineDocumentArtifacts(
  rules: RulesDocument,
  config: ToolConfig,
): BuildArtifact[] {
  return (config.generated.deadlineDocuments ?? []).flatMap((mapping) =>
    collectDeadlineDocumentArtifactsForMapping(rules, config, mapping),
  );
}

function collectTaggedDocumentSummaryArtifact(
  rules: RulesDocument,
  config: ToolConfig,
  mapping: TaggedDocumentSummaryMappingConfig,
): BuildArtifact | null {
  if (mapping.source.collection !== "FRR") {
    throw new Error(
      `Unsupported source collection: ${mapping.source.collection}`,
    );
  }

  const relativePath = normalizeGeneratedPath(mapping.output);
  const sourceDocumentEntries = sourceTaggedDocumentSummaryDocuments(
    rules,
    mapping,
  );
  const { rows, documents, stats } = buildTaggedDocumentSummaryRows(
    sourceDocumentEntries,
    relativePath,
    rules,
    config,
    mapping,
  );

  if (!rows.length && mapping.emptyBehavior === "skip") {
    return null;
  }

  return {
    relativePath,
    outputPath: resolveGeneratedOutputPath(config, relativePath),
    templatePath: resolveToolPath(
      mapping.template ?? "templates/tagged-document-summary.hbs",
    ),
    mappingId: mapping.id,
    title: mapping.title,
    documentType: "FRR_TAGGED_SUMMARY",
    context: buildDocumentContext(mapping.title, {
      introduction: mapping.introduction,
      pictoSpan: pictographSpan(config, relativePath),
      tags: versionTags(taggedDocumentSummaryTypes(mapping)),
      taggedDocumentSummaryRows: rows,
      taggedDocumentSummaryStats: stats,
    }),
  };
}

function collectTaggedDocumentSummaryArtifacts(
  rules: RulesDocument,
  config: ToolConfig,
): BuildArtifact[] {
  return (config.generated.taggedDocumentSummaries ?? [])
    .map((mapping) =>
      collectTaggedDocumentSummaryArtifact(rules, config, mapping),
    )
    .filter((artifact): artifact is BuildArtifact => artifact !== null);
}

function collectReferenceIndexDocumentArtifact(
  rules: RulesDocument,
  config: ToolConfig,
  mapping: ReferenceIndexDocumentMappingConfig,
  profile?: ProviderDownload,
): BuildArtifact | null {
  if (mapping.source.collection !== "FRR") {
    throw new Error(
      `Unsupported source collection: ${mapping.source.collection}`,
    );
  }

  const sourceDocumentEntries = sourceReferenceIndexDocuments(rules, mapping);
  if (!sourceDocumentEntries.length) {
    return null;
  }

  const relativePath = normalizeGeneratedPath(mapping.output);
  const referenceIndexRows = buildReferenceIndexRows(
    sourceDocumentEntries,
    relativePath,
    rules,
    config,
    mapping,
  );
  if (!referenceIndexRows.length && mapping.emptyBehavior === "skip") {
    return null;
  }

  return {
    relativePath,
    outputPath: resolveGeneratedOutputPath(config, relativePath),
    templatePath: resolveToolPath(mapping.template ?? config.paths.template),
    mappingId: mapping.id,
    title: mapping.title,
    documentType: "FRR_REFERENCE_INDEX",
    context: buildDocumentContext(mapping.title, {
      introduction: mapping.introduction,
      description: mapping.description,
      purpose: mapping.purpose,
      pictoSource: "machine",
      pictoSpan: pictographSpan(config, relativePath),
      providerRulesDownload: profile && {
        label: `${profile.type} Class ${profile.className}`,
        definitionsHref: relativeGeneratedHref(relativePath, "sources/rules.md") + "#complete-rules-and-definitions",
        table: providerTable([profile], relativePath),
      },
      referenceIndexRows,
    }),
  };
}

function collectReferenceIndexDocumentArtifacts(
  rulesFor: MappingRules,
  config: ToolConfig,
  profiles: ReadonlyMap<string, ProviderDownload>,
): BuildArtifact[] {
  return (config.generated.referenceIndexDocuments ?? [])
    .map((mapping) =>
      collectReferenceIndexDocumentArtifact(
        rulesFor(mapping), config, mapping,
        profiles.get(`${mapping.source.providerProfile}/${mappingClasses(mapping)[0]?.toLowerCase()}`),
      ),
    )
    .filter((artifact): artifact is BuildArtifact => artifact !== null);
}

function addUniqueParagraphs(target: string[], paragraphs: string[]): void {
  const existingParagraphs = new Set(target);

  for (const paragraph of paragraphs) {
    if (existingParagraphs.has(paragraph)) {
      continue;
    }

    target.push(paragraph);
    existingParagraphs.add(paragraph);
  }
}

function buildFrrCollectionSectionViewModel(
  document: RequirementDocumentSource,
  mapping: FrrCollectionDocumentMappingConfig,
  doNotLinkTerms: DoNotLinkTermIndex,
  ruleLinkContext: RuleLinkContext,
): SectionViewModel | null {
  const requirements: RequirementViewModel[] = [];
  const descriptionParagraphs = splitParagraphs(document.info.purpose);
  const allowedSections = mapping.source.sections;
  const definitionsHref = mapping.definitionsHref ?? "definitions/";
  const rulesHref = mapping.rulesHref ?? "";
  const subsets = subsetsForVersions(document.info, mappingVersions(mapping));
  const applicabilityGroups: ApplicabilityGroupViewModel[] = [];

  for (const bucketName of configuredBuckets(mapping)) {
    const bucket = document.data[bucketName];
    if (!bucket) {
      continue;
    }

    for (const [subsetKey, sectionRequirements] of Object.entries(bucket)) {
      if (allowedSections && !allowedSections.includes(subsetKey)) {
        continue;
      }

      const matchingRequirements = Object.entries(sectionRequirements).filter(
        ([, requirement]) =>
          ruleMatchesApplicability(requirement, subsets[subsetKey], mapping),
      );
      if (!matchingRequirements.length) {
        continue;
      }

      addUniqueParagraphs(
        descriptionParagraphs,
        splitParagraphs(subsets[subsetKey]?.description),
      );
      mergeApplicabilityGroups(
        applicabilityGroups,
        matchingRequirements.flatMap(([, requirement]) =>
          subsetApplicabilityGroups(
            {
              applicability: effectiveRuleApplicability(
                subsets[subsetKey],
                requirement,
              ),
            },
            mapping,
          ),
        ),
      );

      for (const [id, requirement] of matchingRequirements) {
        requirements.push(
          buildRequirementViewModel(
            id,
            requirement,
            definitionsHref,
            rulesHref,
            doNotLinkTerms,
            ruleLinkContext,
            renderedRuleClasses(
              requirement,
              subsets[subsetKey],
              mapping,
            ),
          ),
        );
      }
    }
  }

  if (!requirements.length) {
    return null;
  }

  return {
    title: document.info.name,
    anchorId: sectionAnchorId(
      document.info.short_name ?? document.info.web_name,
      document.info.name,
    ),
    anchorAttribute: sectionAnchorAttribute(
      document.info.short_name ?? document.info.web_name,
      document.info.name,
    ),
    isSubsetSection: false,
    descriptionParagraphs,
    applicabilityGroups,
    requirements,
  };
}

function collectFrrCollectionDocumentArtifact(
  rules: RulesDocument,
  config: ToolConfig,
  mapping: FrrCollectionDocumentMappingConfig,
  doNotLinkTerms: DoNotLinkTermIndex,
  ruleIndex: RuleIndex,
  rulePageIndex: RulePageIndex,
  ksiIndex: KsiIndex,
  ksiPageIndex: KsiPageIndex,
  oscalCatalog: OscalCatalog,
  controlReferenceIndex: ControlReferenceIndex,
): BuildArtifact | null {
  if (mapping.source.collection !== "FRR") {
    throw new Error(
      `Unsupported source collection: ${mapping.source.collection}`,
    );
  }

  const relativePath = normalizeGeneratedPath(mapping.output);
  const sourceDocumentEntries = sourceDocuments(rules, mapping);
  const sections = sourceDocumentEntries
    .map(({ document }) =>
      buildFrrCollectionSectionViewModel(document, mapping, doNotLinkTerms, {
        currentMapping: mapping,
        currentRelativePath: relativePath,
        ruleIndex,
        rulePageIndex,
        ksiIndex,
        ksiPageIndex,
        oscalCatalog,
        controlReferenceIndex,
      }),
    )
    .filter((section): section is SectionViewModel => section !== null);

  if (!sections.length && mapping.emptyBehavior === "skip") {
    return null;
  }

  return {
    relativePath,
    outputPath: resolveGeneratedOutputPath(config, relativePath),
    templatePath: resolveToolPath(mapping.template ?? config.paths.template),
    mappingId: mapping.id,
    title: mapping.title,
    documentType: "FRR",
    context: buildDocumentContext(mapping.title, {
      introduction: mapping.introduction,
      pictoSpan: pictographSpan(config, relativePath),
      tags: versionTags(mappingVersions(mapping)),
      isRequirementsDocument: true,
      sections,
    }),
  };
}

function collectFrrCollectionDocumentArtifacts(
  rules: RulesDocument,
  config: ToolConfig,
  doNotLinkTerms: DoNotLinkTermIndex,
  ruleIndex: RuleIndex,
  rulePageIndex: RulePageIndex,
  ksiIndex: KsiIndex,
  ksiPageIndex: KsiPageIndex,
  oscalCatalog: OscalCatalog,
  controlReferenceIndex: ControlReferenceIndex,
): BuildArtifact[] {
  return (config.generated.frrCollectionDocuments ?? [])
    .map((mapping) =>
      collectFrrCollectionDocumentArtifact(
        rules,
        config,
        mapping,
        doNotLinkTerms,
        ruleIndex,
        rulePageIndex,
        ksiIndex,
        ksiPageIndex,
        oscalCatalog,
        controlReferenceIndex,
      ),
    )
    .filter((artifact): artifact is BuildArtifact => artifact !== null);
}

function collectSingleRuleDocumentArtifact(
  rules: RulesDocument,
  config: ToolConfig,
  mapping: RuleDocumentMappingConfig,
  doNotLinkTerms: DoNotLinkTermIndex,
  ruleIndex: RuleIndex,
  rulePageIndex: RulePageIndex,
  ksiIndex: KsiIndex,
  ksiPageIndex: KsiPageIndex,
  oscalCatalog: OscalCatalog,
  controlReferenceIndex: ControlReferenceIndex,
): BuildArtifact | null {
  if (mapping.source.collection !== "FRR") {
    throw new Error(
      `Unsupported source collection: ${mapping.source.collection}`,
    );
  }

  const sourceDocumentEntries = sourceDocuments(rules, mapping);
  const firstDocument = sourceDocumentEntries[0]?.document;
  if (!firstDocument) {
    throw new Error(
      `Rule document mapping "${mapping.id}" matched no FRR documents.`,
    );
  }

  const documents = sourceDocumentEntries.map((entry) => entry.document);
  const versions = mappingVersions(mapping);
  const relativePath = normalizeGeneratedPath(
    renderRuleDocumentOutput(mapping),
  );
  const sections = buildConfiguredSections(documents, mapping, doNotLinkTerms, {
    currentMapping: mapping,
    currentRelativePath: relativePath,
    ruleIndex,
    rulePageIndex,
    ksiIndex,
    ksiPageIndex,
    oscalCatalog,
    controlReferenceIndex,
  });
  if (!sections.length && mapping.emptyBehavior === "skip") {
    return null;
  }

  const title = mapping.title ?? firstDocument.info.name;
  const purposeParagraphs =
    documents.length === 1 ? splitParagraphs(firstDocument.info.purpose) : [];
  const flows =
    documents.length === 1
      ? buildFlowViewModels(
          firstDocument.info,
          versions,
          buildRequirementIndex(sections),
        )
      : [];
  const effectiveEntries =
    mapping.includeEffectiveDates === false || documents.length !== 1
      ? []
      : toEffectiveEntries(firstDocument.info, versions);

  return {
    relativePath,
    outputPath: resolveGeneratedOutputPath(config, relativePath),
    templatePath: resolveToolPath(mapping.template ?? config.paths.template),
    mappingId: mapping.id,
    sourceDocument:
      sourceDocumentEntries.length === 1
        ? sourceDocumentEntries[0]?.key
        : undefined,
    title,
    documentType: "FRR",
    context: buildDocumentContext(title, {
      introduction: mapping.introduction,
      pictoSpan: pictographSpan(config, relativePath),
      tags: versionTags(versions),
      purposeParagraphs,
      tableOfContents: buildSectionTableOfContents(sections),
      effectiveEntries,
      flows,
      isRequirementsDocument: true,
      sections,
    }),
  };
}

function collectDocumentRuleDocumentArtifacts(
  rules: RulesDocument,
  config: ToolConfig,
  mapping: RuleDocumentMappingConfig,
  doNotLinkTerms: DoNotLinkTermIndex,
  ruleIndex: RuleIndex,
  rulePageIndex: RulePageIndex,
  ksiIndex: KsiIndex,
  ksiPageIndex: KsiPageIndex,
  oscalCatalog: OscalCatalog,
  controlReferenceIndex: ControlReferenceIndex,
): BuildArtifact[] {
  if (mapping.source.collection !== "FRR") {
    throw new Error(
      `Unsupported source collection: ${mapping.source.collection}`,
    );
  }

  return sourceDocuments(rules, mapping)
    .map(({ key, document }): BuildArtifact | null => {
      const versions = mappingVersions(mapping);
      const relativePath = normalizeGeneratedPath(
        renderRuleDocumentOutput(mapping, document.info.web_name),
      );
      const sections = buildConfiguredSections(
        [document],
        mapping,
        doNotLinkTerms,
        {
          currentMapping: mapping,
          currentRelativePath: relativePath,
          ruleIndex,
          rulePageIndex,
          ksiIndex,
          ksiPageIndex,
          oscalCatalog,
          controlReferenceIndex,
        },
      );
      if (!sections.length && mapping.emptyBehavior === "skip") {
        return null;
      }

      const title = document.info.name;
      const effectiveEntries =
        mapping.includeEffectiveDates === false
          ? []
          : toEffectiveEntries(document.info, versions);

      return {
        relativePath,
        outputPath: resolveGeneratedOutputPath(config, relativePath),
        templatePath: resolveToolPath(
          mapping.template ?? config.paths.template,
        ),
        mappingId: mapping.id,
        sourceDocument: key,
        title,
        documentType: "FRR",
        context: buildDocumentContext(title, {
          introduction: mapping.introduction,
          pictoSpan: pictographSpan(config, relativePath),
          tags: versionTags(versions),
          purposeParagraphs: splitParagraphs(document.info.purpose),
          tableOfContents: buildSectionTableOfContents(sections),
          effectiveEntries,
          flows: buildFlowViewModels(
            document.info,
            versions,
            buildRequirementIndex(sections),
          ),
          isRequirementsDocument: true,
          sections,
        }),
      };
    })
    .filter((artifact): artifact is BuildArtifact => artifact !== null);
}

function buildRelatedRuleSections(
  relatedRules: MissingRelatedRule[],
  rules: RulesDocument,
  ruleIndex: RuleIndex,
  mapping: RuleDocumentMappingConfig,
  doNotLinkTerms: DoNotLinkTermIndex,
  ruleLinkContext: RuleLinkContext,
): SectionViewModel[] {
  const sections = new Map<string, SectionViewModel>();
  const configuredGroups = mapping.relatedRulesGroups ?? [];
  const groupedRelatedRules = relatedRules
    .map((relatedRule) => {
      const groupIndex = configuredGroups.findIndex((group) =>
        group.sourceRuleIds.some((sourceRuleId) =>
          relatedRule.sourceRuleIds.includes(sourceRuleId),
        ),
      );

      return {
        relatedRule,
        groupIndex: groupIndex >= 0 ? groupIndex : configuredGroups.length,
        group: groupIndex >= 0 ? configuredGroups[groupIndex] : undefined,
      };
    })
    .sort(
      (left, right) =>
        left.groupIndex - right.groupIndex ||
        compareRelatedRuleIds(
          left.relatedRule.id,
          right.relatedRule.id,
          rules,
          ruleIndex,
        ),
    );

  for (const { relatedRule, group, groupIndex } of groupedRelatedRules) {
    const rule = ruleIndex.get(relatedRule.id);
    if (!rule) {
      continue;
    }

    const document = rules.FRR[rule.documentKey];
    if (!document) {
      continue;
    }

    const sectionTitle = document.info.short_name
      ? `${document.info.name} (${document.info.short_name})`
      : document.info.name;
    const groupTitle =
      group?.title ??
      (configuredGroups.length
        ? (mapping.relatedRulesUngroupedTitle ?? "Other Related Rules")
        : undefined);
    const groupedSectionTitle = groupTitle
      ? `${groupTitle}: ${sectionTitle}`
      : sectionTitle;
    const sectionKey = `${groupIndex}:${rule.documentKey}`;
    const section = sections.get(sectionKey) ?? {
      title: groupedSectionTitle,
      anchorId: sectionAnchorId(sectionKey, groupedSectionTitle),
      anchorAttribute: sectionAnchorAttribute(sectionKey, groupedSectionTitle),
      isSubsetSection: false,
      descriptionParagraphs: splitParagraphs(document.info.purpose),
      applicabilityGroups: [],
      requirements: [],
    };

    section.requirements.push(
      buildRequirementViewModel(
        rule.id,
        rule.requirement,
        mapping.definitionsHref ?? "definitions/",
        mapping.rulesHref ?? "",
        doNotLinkTerms,
        ruleLinkContext,
        mappingClasses(mapping),
      ),
    );
    sections.set(sectionKey, section);
  }

  return Array.from(sections.values());
}

function collectRelatedRuleDocumentArtifact(
  rules: RulesDocument,
  config: ToolConfig,
  mapping: RuleDocumentMappingConfig,
  doNotLinkTerms: DoNotLinkTermIndex,
  ruleIndex: RuleIndex,
  rulePageIndex: RulePageIndex,
  ksiIndex: KsiIndex,
  ksiPageIndex: KsiPageIndex,
  oscalCatalog: OscalCatalog,
  controlReferenceIndex: ControlReferenceIndex,
): BuildArtifact | null {
  if (!mapping.relatedRulesOutput) {
    return null;
  }

  if (mapping.source.collection !== "FRR") {
    throw new Error(
      `Unsupported source collection: ${mapping.source.collection}`,
    );
  }

  const relatedRules = missingRelatedRulesForMapping(rules, ruleIndex, mapping);
  if (!relatedRules.length) {
    return null;
  }

  const relativePath = normalizeGeneratedPath(mapping.relatedRulesOutput);
  const title = mapping.relatedRulesTitle ?? "Related Rules";
  const sections = buildRelatedRuleSections(
    relatedRules,
    rules,
    ruleIndex,
    mapping,
    doNotLinkTerms,
    {
      currentMapping: mapping,
      currentRelativePath: relativePath,
      ruleIndex,
      rulePageIndex,
      ksiIndex,
      ksiPageIndex,
      oscalCatalog,
      controlReferenceIndex,
    },
  );

  return {
    relativePath,
    outputPath: resolveGeneratedOutputPath(config, relativePath),
    templatePath: resolveToolPath(mapping.template ?? config.paths.template),
    mappingId: mapping.id,
    title,
    documentType: "FRR",
    context: buildDocumentContext(title, {
      introduction: mapping.introduction,
      pictoSpan: pictographSpan(config, relativePath),
      tags: versionTags(mappingVersions(mapping)),
      purposeParagraphs: [
        mapping.relatedRulesGroups?.length
          ? "These rules are referenced by this ruleset reference but are not otherwise included in this generated class-specific ruleset. They are grouped by how the source rules characterize them."
          : "These rules are referenced by this ruleset reference but are not otherwise included in this generated class-specific ruleset.",
      ],
      tableOfContents: buildSectionTableOfContents(sections),
      isRequirementsDocument: true,
      sections,
    }),
  };
}

function collectRelatedRuleDocumentArtifacts(
  rules: RulesDocument,
  config: ToolConfig,
  doNotLinkTerms: DoNotLinkTermIndex,
  ruleIndex: RuleIndex,
  rulePageIndex: RulePageIndex,
  ksiIndex: KsiIndex,
  ksiPageIndex: KsiPageIndex,
  oscalCatalog: OscalCatalog,
  controlReferenceIndex: ControlReferenceIndex,
): BuildArtifact[] {
  return config.generated.ruleDocuments
    .map((mapping) =>
      collectRelatedRuleDocumentArtifact(
        rules,
        config,
        mapping,
        doNotLinkTerms,
        ruleIndex,
        rulePageIndex,
        ksiIndex,
        ksiPageIndex,
        oscalCatalog,
        controlReferenceIndex,
      ),
    )
    .filter((artifact): artifact is BuildArtifact => artifact !== null);
}

function collectRuleDocumentArtifacts(
  rules: RulesDocument,
  config: ToolConfig,
  mapping: RuleDocumentMappingConfig,
  doNotLinkTerms: DoNotLinkTermIndex,
  ruleIndex: RuleIndex,
  rulePageIndex: RulePageIndex,
  ksiIndex: KsiIndex,
  ksiPageIndex: KsiPageIndex,
  oscalCatalog: OscalCatalog,
  controlReferenceIndex: ControlReferenceIndex,
): BuildArtifact[] {
  if (mapping.outputMode === "documents") {
    return collectDocumentRuleDocumentArtifacts(
      rules,
      config,
      mapping,
      doNotLinkTerms,
      ruleIndex,
      rulePageIndex,
      ksiIndex,
      ksiPageIndex,
      oscalCatalog,
      controlReferenceIndex,
    );
  }

  const artifact = collectSingleRuleDocumentArtifact(
    rules,
    config,
    mapping,
    doNotLinkTerms,
    ruleIndex,
    rulePageIndex,
    ksiIndex,
    ksiPageIndex,
    oscalCatalog,
    controlReferenceIndex,
  );
  return artifact ? [artifact] : [];
}

function collectTrigramDocumentArtifacts(
  rules: RulesDocument,
  config: ToolConfig,
  targets: BuildArtifact[],
): BuildArtifact[] {
  return (config.generated.trigramDocuments ?? []).map((mapping) => {
    const relativePath = normalizeGeneratedPath(mapping.output);
    const rows: TrigramRowViewModel[] = [];
    const identifiers = new Set<string>();
    const targetFor = (
      mappingId: string,
      sourceDocument?: string,
    ): BuildArtifact => {
      const matches = targets.filter(
        (artifact) =>
          artifact.mappingId === mappingId &&
          (sourceDocument === undefined ||
            artifact.sourceDocument === sourceDocument),
      );
      if (matches.length !== 1) {
        throw new Error(
          `Trigram mapping "${mapping.id}" requires one target from "${mappingId}"${sourceDocument ? ` for ${sourceDocument}` : ""}; found ${matches.length}.`,
        );
      }
      return matches[0]!;
    };
    const addRow = (
      trigram: string,
      name: string,
      type: TrigramRowViewModel["type"],
      target: BuildArtifact | undefined,
      anchor?: string,
      page?: string,
    ) => {
      if (identifiers.has(trigram)) {
        throw new Error(
          `Duplicate trigram "${trigram}" in mapping "${mapping.id}".`,
        );
      }
      if (
        target &&
        anchor &&
        !target.context.sections.some((section) => section.anchorId === anchor)
      ) {
        throw new Error(
          `Trigram "${trigram}" targets missing section "${anchor}" in ${target.relativePath}.`,
        );
      }
      identifiers.add(trigram);
      rows.push({
        trigram: markdownTableCell(trigram),
        name: markdownTableCell(name),
        type,
        href: target
          ? relativeGeneratedHref(relativePath, target.relativePath) +
            (anchor ? `#${anchor}` : "")
          : page
            ? relativeGeneratedHref(relativePath, page)
            : undefined,
      });
    };

    addRow(
      rules.FRD.info.short_name ?? "FRD",
      rules.FRD.info.name,
      "Collection",
      targetFor(mapping.definitionDocumentMappingId),
    );
    for (const collection of mapping.collections) {
      if (Boolean(collection.mappingId) === Boolean(collection.page)) {
        throw new Error(
          `Trigram ${collection.trigram} requires exactly one mappingId or page.`,
        );
      }
      addRow(
        collection.trigram,
        collection.name,
        "Collection",
        collection.mappingId ? targetFor(collection.mappingId) : undefined,
        undefined,
        collection.page,
      );
    }
    const subsetTrigrams = new Set<string>();
    const subsetOccurrences = new Map<string, number>();
    for (const document of Object.values(rules.FRR)) {
      for (const key of Object.keys(document.info.subsets ?? {})) {
        subsetOccurrences.set(key, (subsetOccurrences.get(key) ?? 0) + 1);
      }
    }
    const ruleDocuments = Object.entries(rules.FRR).sort(
      ([keyA, a], [keyB, b]) =>
        (a.info.short_name ?? keyA).localeCompare(
          b.info.short_name ?? keyB,
          "en",
        ),
    );
    for (const [key, document] of ruleDocuments) {
      const trigram = document.info.short_name ?? key;
      const target = targetFor(mapping.ruleDocumentMappingId, key);
      addRow(trigram, document.info.name, "Ruleset", target);
      for (const [subsetKey, subset] of Object.entries(
        document.info.subsets ?? {},
      )) {
        // Shared subset trigrams keep the first alphabetical name, without a link.
        if (subsetTrigrams.has(subsetKey)) continue;
        subsetTrigrams.add(subsetKey);
        addRow(
          subsetKey,
          subset.name ?? subsetKey,
          "Ruleset subset",
          subsetOccurrences.get(subsetKey) === 1 ? target : undefined,
          sectionAnchorId(subsetKey, subset.name ?? subsetKey),
        );
      }
    }
    const ksiTarget = targetFor(mapping.ksiDocumentMappingId);
    for (const [key, theme] of Object.entries(rules.KSI)) {
      addRow(
        theme.short_name ?? key,
        theme.name,
        "KSI theme",
        ksiTarget,
        sectionAnchorId(theme.short_name ?? theme.id ?? key, theme.name),
      );
    }
    rows.sort((a, b) => a.trigram.localeCompare(b.trigram, "en"));
    return {
      relativePath,
      outputPath: resolveGeneratedOutputPath(config, relativePath),
      templatePath: resolveToolPath(
        mapping.template ?? "templates/trigrams.hbs",
      ),
      mappingId: mapping.id,
      title: mapping.title,
      documentType: "TRIGRAMS",
      context: buildDocumentContext(mapping.title, {
        description: mapping.description,
        pictoSource: "machine",
        pictoSpan: pictographSpan(config, relativePath),
        trigramRows: rows,
        introduction: mapping.introduction,
      }),
    };
  });
}

type MappingRules = (mapping: {
  id: string;
  source: { providerProfile?: RuleType; classes?: string[] };
}) => RulesDocument;

export function collectArtifacts(
  rules: RulesDocument,
  config: ToolConfig = DEFAULT_CONFIG,
  profiles?: ReadonlyMap<string, ProviderDownload>,
): BuildArtifact[] {
  const downloads = new Map(profiles);
  const scopedDocuments = new Map<string, RulesDocument>();
  const rulesFor: MappingRules = (mapping) => {
    const type = mapping.source.providerProfile;
    if (!type) return rules;
    const classes = mappingClasses(mapping);
    if (classes.length !== 1) throw new Error(`${mapping.id} requires one provider profile class`);
    const className = classes[0]!;
    const key = `${type}/${className.toLowerCase()}`;
    if (!publishedProviderClasses[type].includes(className.toLowerCase()))
      throw new Error(`Provider profile ${key} is not published by this site`);
    let document = scopedDocuments.get(key);
    if (!document) {
      let download = downloads.get(key);
      if (!download) {
        if (profiles) throw new Error(`Missing provider profile ${key} for ${mapping.id}`);
        const { data, formatted } = exportProfile(config.paths.rulesFile, type, className);
        download = providerDownload(type, className, data, formatted);
        downloads.set(key, download);
      }
      const profile = download.data;
      const collection = type === "20x" ? "KSI" : "CTL";
      if (!profile.FRR || !profile[collection]) {
        throw new Error(`Provider profile ${key} requires FRR and ${collection}`);
      }
      document = {
        ...profile,
        FRD: rules.FRD,
        KSI: profile.KSI ?? {},
        CTL: profile.CTL ?? {},
      };
      scopedDocuments.set(key, document);
    }
    return document;
  };
  const artifacts: BuildArtifact[] = [];
  const oscalCatalog = configuredOscalCatalog(config);
  const controlReferenceIndex = buildControlReferenceIndex(
    config,
    oscalCatalog,
  );
  const doNotLinkTerms = buildDoNotLinkTermIndex(rules.FRD);
  const ruleIndex = buildRuleIndex(rules);
  const ksiIndex = buildKsiIndex(rules);
  const ksiPageIndex = buildKsiPageIndex(rulesFor, config, ruleIndex, ksiIndex);
  const baseRulePageIndex = buildRulePageIndex(rulesFor, config, ruleIndex);
  const rulePageIndex = buildRelatedRulePageIndex(
    rules,
    config,
    ruleIndex,
    baseRulePageIndex,
  );

  artifacts.push(...collectDefinitionDocumentArtifacts(rules, config));
  artifacts.push(
    ...collectConfiguredKsiDocumentArtifacts(
      rulesFor,
      config,
      doNotLinkTerms,
      ruleIndex,
      ksiIndex,
      controlReferenceIndex,
    ),
  );
  artifacts.push(
    ...collectConfiguredControlDocumentArtifacts(rules, config, oscalCatalog),
  );
  artifacts.push(
    ...collectFullControlReferenceArtifacts(rulesFor, config, oscalCatalog),
  );
  artifacts.push(...collectDeadlineDocumentArtifacts(rules, config));
  artifacts.push(...collectTaggedDocumentSummaryArtifacts(rules, config));
  artifacts.push(...collectReferenceIndexDocumentArtifacts(rulesFor, config, downloads));
  artifacts.push(
    ...collectFrrCollectionDocumentArtifacts(
      rules,
      config,
      doNotLinkTerms,
      ruleIndex,
      rulePageIndex,
      ksiIndex,
      ksiPageIndex,
      oscalCatalog,
      controlReferenceIndex,
    ),
  );

  for (const mapping of config.generated.ruleDocuments) {
    artifacts.push(
      ...collectRuleDocumentArtifacts(
        rulesFor(mapping),
        config,
        mapping,
        doNotLinkTerms,
        ruleIndex,
        rulePageIndex,
        ksiIndex,
        ksiPageIndex,
        oscalCatalog,
        controlReferenceIndex,
      ),
    );
  }
  artifacts.push(
    ...collectRelatedRuleDocumentArtifacts(
      rules,
      config,
      doNotLinkTerms,
      ruleIndex,
      rulePageIndex,
      ksiIndex,
      ksiPageIndex,
      oscalCatalog,
      controlReferenceIndex,
    ),
  );

  artifacts.push(...collectTrigramDocumentArtifacts(rules, config, artifacts));

  const searchConfig = config.generated.search;
  const searchablePages = searchConfig
    ? searchableNavigationPages(
        parseToml(
          readFileSync(resolveToolPath(config.paths.zensicalConfig), "utf8"),
        ),
        searchConfig.includedNavigationSections,
      )
    : undefined;
  const searchContentTypes = new Set(["FRR", "KSI", "CTL", "CTL_REFERENCE"]);

  return artifacts.map((artifact) => {
    const description = pageDescription(artifact, rules, config);
    return {
      ...artifact,
      context: {
        ...artifact.context,
        description,
        yamlDescription: JSON.stringify(description),
        searchExclude:
          searchablePages !== undefined &&
          searchContentTypes.has(artifact.documentType) &&
          !searchablePages.has(artifact.relativePath),
        tags: mergeGeneratedZensicalTags(
          artifact.context.tags,
          artifact.relativePath,
          artifact.documentType,
          generatedArtifactAffectedParties(artifact, config),
        ),
      },
    };
  });
}

interface GeneratedManifest {
  files: string[];
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

function generatedManifestPath(config: ToolConfig): string {
  return resolveGeneratedOutputPath(config, config.generated.manifest);
}

async function readGeneratedManifest(
  config: ToolConfig,
): Promise<GeneratedManifest> {
  const manifestPath = generatedManifestPath(config);
  if (!(await fileExists(manifestPath))) {
    return { files: [] };
  }

  const source = await readFile(manifestPath, "utf8");
  return JSON.parse(source) as GeneratedManifest;
}

async function contentFileExists(
  config: ToolConfig,
  relativePath: string,
): Promise<boolean> {
  const contentPath = path.resolve(
    resolveToolPath(config.paths.content),
    relativePath,
  );
  assertPathInside(
    resolveToolPath(config.paths.content),
    contentPath,
    "Content path",
  );
  return fileExists(contentPath);
}

async function assertNoContentCollisions(
  config: ToolConfig,
  artifacts: BuildArtifact[],
): Promise<void> {
  for (const artifact of artifacts) {
    if (await contentFileExists(config, artifact.relativePath)) {
      throw new Error(
        `Generated output "${artifact.relativePath}" would shadow content/${artifact.relativePath}. Move the mapping in tools/config.json before building.`,
      );
    }
  }
}

function assertUniqueGeneratedOutputs(artifacts: BuildArtifact[]): void {
  const mappingByPath = new Map<string, string>();

  for (const artifact of artifacts) {
    const existingMappingId = mappingByPath.get(artifact.relativePath);
    if (existingMappingId) {
      throw new Error(
        `Generated output "${artifact.relativePath}" is produced by multiple mappings: ${existingMappingId}, ${artifact.mappingId}.`,
      );
    }

    mappingByPath.set(artifact.relativePath, artifact.mappingId);
  }
}

async function cleanupGeneratedFiles(
  config: ToolConfig,
  retained: Set<string>,
): Promise<void> {
  const manifest = await readGeneratedManifest(config);

  for (const relativePath of manifest.files) {
    if (retained.has(relativePath)) continue;
    if (await contentFileExists(config, relativePath)) {
      continue;
    }

    const outputPath = resolveGeneratedOutputPath(config, relativePath);
    await rm(outputPath, { force: true });
  }
}

async function writeGeneratedManifest(
  config: ToolConfig,
  artifacts: BuildArtifact[],
): Promise<void> {
  const manifestPath = generatedManifestPath(config);
  const manifest: GeneratedManifest = {
    files: artifacts.map((artifact) => artifact.relativePath).sort(),
  };

  await mkdir(path.dirname(manifestPath), { recursive: true });
  await writeIfChanged(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
}

export async function buildMarkdown(
  config?: ToolConfig,
  profiles?: ReadonlyMap<string, ProviderDownload>,
): Promise<BuildSummary> {
  const toolConfig = config ?? (await loadToolConfig());
  const rules = await loadRules(toolConfig);
  const artifacts = collectArtifacts(rules, toolConfig, profiles);
  const partialsDir = resolveToolPath(toolConfig.paths.partials);
  const templates = new Map<string, (context: DocumentViewModel) => string>();

  assertUniqueGeneratedOutputs(artifacts);
  await assertNoContentCollisions(toolConfig, artifacts);
  const renderedArtifacts: Array<{ outputPath: string; rendered: string }> = [];

  for (const artifact of artifacts) {
    const template =
      templates.get(artifact.templatePath) ??
      (await loadTemplate(artifact.templatePath, partialsDir));
    templates.set(artifact.templatePath, template);

    const rendered = `${template(artifact.context).trim()}\n`;
    renderedArtifacts.push({ outputPath: artifact.outputPath, rendered });
  }

  await renderContentPictographs(toolConfig);
  for (const { outputPath, rendered } of renderedArtifacts) {
    await writeIfChanged(outputPath, rendered);
  }
  await cleanupGeneratedFiles(
    toolConfig,
    new Set(artifacts.map((a) => a.relativePath)),
  );
  await writeGeneratedManifest(toolConfig, artifacts);

  return {
    artifactCount: artifacts.length,
    artifacts,
  };
}

if (import.meta.main) {
  buildMarkdown()
    .then((summary) => {
      console.log(`Generated ${summary.artifactCount} markdown files.`);
      for (const artifact of summary.artifacts) {
        console.log(`- ${artifact.relativePath}`);
      }
    })
    .catch((error) => {
      console.error("Failed to build markdown files.");
      console.error(error);
      process.exitCode = 1;
    });
}
