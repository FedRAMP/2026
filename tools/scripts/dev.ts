import { buildSources } from "./build-sources";
import { parse as parseToml } from "smol-toml";
import { searchableNavigationPages } from "./search-exclusions";
import { spawn } from "node:child_process";
import { buildLlmExports, runtimeConfigPath } from "./build-llms";
import fs, { watch } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildMarkdown } from "./build-markdown";
import {
  assertPathInside,
  CONFIG_FILE,
  REPO_ROOT,
  loadToolConfig,
  resolveToolPath,
  zensicalBinary,
} from "./config";
import { deploy } from "./deploy";

const BUILD_SCRIPT = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "build-markdown.ts",
);

export interface ContentSnapshot {
  exists: boolean;
  kind: "directory" | "file" | "other";
  mtimeMs: number;
  size: number;
}

let isBuilding = false;
let buildQueued = false;
let buildTimer: ReturnType<typeof setTimeout> | null = null;
type DeployMode = "none" | "content" | "full";

interface PipelineRequest {
  regenerate: boolean;
  contentChanges: ContentChange[];
  deployMode: DeployMode;
}

export interface ContentChange {
  next: ContentSnapshot;
  previous: ContentSnapshot | undefined;
  relativePath: string;
}

export interface ContentSyncSummary {
  copiedFiles: number;
  needsFullDeploy: boolean;
  removedFiles: number;
  reloadTargets: string[];
}

let pendingRegenerate = false;
let queuedRegenerate = false;
let lastSearchSignature: string | undefined;
let fullDeployPending = false;
let stopPreviewForDeploy: (() => Promise<void>) | undefined;
let onPipelineSuccess: (() => void) | undefined;

export function navigationSearchSignature(
  source: string,
  sections: string[][],
): string {
  const navigation = parseToml(source);
  return JSON.stringify(
    [...searchableNavigationPages(navigation, sections)].sort(),
  );
}

let pendingDeployMode: DeployMode = "none";
let queuedDeployMode: DeployMode = "none";
const pendingContentChanges = new Map<string, ContentChange>();
const queuedContentChanges = new Map<string, ContentChange>();
let devReloadTarget: string | null = null;
// Zensical can miss a file event that lands while it is rebuilding, so send a
// second post-build touch to the final src file.
const PREVIEW_RELOAD_SIGNAL_DELAYS_MS = [200, 1000];

function mergeDeployMode(left: DeployMode, right: DeployMode): DeployMode {
  if (left === "full" || right === "full") {
    return "full";
  }

  if (left === "content" || right === "content") {
    return "content";
  }

  return "none";
}

function addContentChanges(
  target: Map<string, ContentChange>,
  changes: ContentChange[],
): void {
  for (const change of changes) {
    target.set(change.relativePath, change);
  }
}

async function runPipeline(
  reason: string,
  request: PipelineRequest,
): Promise<void> {
  if (isBuilding) {
    buildQueued = true;
    queuedRegenerate ||= request.regenerate;
    queuedDeployMode = mergeDeployMode(queuedDeployMode, request.deployMode);
    addContentChanges(queuedContentChanges, request.contentChanges);
    return;
  }

  isBuilding = true;
  console.log(`[dev] rebuilding site inputs (${reason})`);

  try {
    const config = await loadToolConfig();
    const searchSignature = navigationSearchSignature(
      fs.readFileSync(resolveToolPath(config.paths.zensicalConfig), "utf8"),
      config.generated.search?.includedNavigationSections ?? [],
    );
    const reloadTargets: string[] = [];

    fullDeployPending ||= request.deployMode === "full";
    if (!fullDeployPending && request.deployMode === "content") {
      const syncSummary = await syncContentChanges(request.contentChanges);
      fullDeployPending = syncSummary.needsFullDeploy;
      if (!fullDeployPending) {
        console.log(
          `[dev] synced ${syncSummary.copiedFiles} changed content file${
            syncSummary.copiedFiles === 1 ? "" : "s"
          }`,
        );
        if (syncSummary.removedFiles > 0) {
          console.log(
            `[dev] removed ${syncSummary.removedFiles} deleted content file${
              syncSummary.removedFiles === 1 ? "" : "s"
            }`,
          );
        }
        reloadTargets.push(...syncSummary.reloadTargets);
      }
    }

    if (fullDeployPending) {
      // A full deploy replaces src/. Let the old reader exit before clearing it.
      await stopPreviewForDeploy?.();
      const deploySummary = await deploy({ clearHtml: false });
      console.log(`[dev] copied ${deploySummary.copiedFiles} content files`);
    }

    if (fullDeployPending || request.regenerate || searchSignature !== lastSearchSignature) {
      const profiles = await buildSources(config);
      const summary = await buildMarkdown(config, profiles);
      console.log(`[dev] generated ${summary.artifactCount} markdown files`);
      if (!fullDeployPending) await signalPreviewReload(reloadTargets);
    } else {
      console.log("[dev] navigation only; skipped Markdown generation");
    }
    await buildLlmExports(config);
    fullDeployPending = false;
    lastSearchSignature = searchSignature;
    onPipelineSuccess?.();
  } catch (error) {
    console.error("[dev] site input build failed");
    console.error(error);
  } finally {
    isBuilding = false;

    if (buildQueued) {
      const nextRequest: PipelineRequest = {
        regenerate: queuedRegenerate,
        contentChanges: Array.from(queuedContentChanges.values()),
        deployMode: queuedDeployMode,
      };
      buildQueued = false;
      queuedDeployMode = "none";
      queuedRegenerate = false;
      queuedContentChanges.clear();
      await runPipeline("queued change", nextRequest);
    }
  }
}

function schedulePipeline(
  reason: string,
  deployMode: DeployMode = "none",
  contentChanges: ContentChange[] = [],
  regenerate = true,
): void {
  pendingRegenerate ||= regenerate;
  pendingDeployMode = mergeDeployMode(pendingDeployMode, deployMode);
  addContentChanges(pendingContentChanges, contentChanges);

  if (buildTimer) {
    clearTimeout(buildTimer);
  }

  buildTimer = setTimeout(() => {
    const nextRequest: PipelineRequest = {
      regenerate: pendingRegenerate,
      contentChanges: Array.from(pendingContentChanges.values()),
      deployMode: pendingDeployMode,
    };
    buildTimer = null;
    pendingDeployMode = "none";
    pendingRegenerate = false;
    pendingContentChanges.clear();
    void runPipeline(reason, nextRequest);
  }, currentWatchDebounceMs);
}

let currentWatchDebounceMs = 1000;

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function resolveChildPath(
  root: string,
  relativePath: string,
  label: string,
): string {
  const targetPath = path.resolve(root, relativePath);
  assertPathInside(root, targetPath, label);
  return targetPath;
}

async function signalPreviewReload(
  relativeTargets: string[] = [],
): Promise<void> {
  const config = await loadToolConfig();
  const srcDir = resolveToolPath(config.paths.src);
  const targetPaths = new Set<string>();

  for (const relativeTarget of relativeTargets) {
    const targetPath = resolveChildPath(
      srcDir,
      relativeTarget,
      "Preview reload target",
    );
    if (fs.existsSync(targetPath)) {
      targetPaths.add(targetPath);
    }
  }

  if (
    targetPaths.size === 0 &&
    devReloadTarget &&
    fs.existsSync(devReloadTarget)
  ) {
    targetPaths.add(devReloadTarget);
  }

  if (targetPaths.size === 0) {
    return;
  }

  let previousDelay = 0;
  for (const delayMs of PREVIEW_RELOAD_SIGNAL_DELAYS_MS) {
    await delay(delayMs - previousDelay);
    previousDelay = delayMs;

    const now = new Date();
    for (const targetPath of targetPaths) {
      fs.utimesSync(targetPath, now, now);
    }
  }
}

function contentSnapshotFor(
  contentDir: string,
  relativeFileName: string,
): ContentSnapshot {
  const targetPath = path.resolve(contentDir, relativeFileName);
  const relativePath = path.relative(contentDir, targetPath);
  if (relativePath.startsWith("..") || path.isAbsolute(relativePath)) {
    return {
      exists: false,
      kind: "other",
      mtimeMs: 0,
      size: 0,
    };
  }

  try {
    const stat = fs.statSync(targetPath);
    const kind = stat.isDirectory()
      ? "directory"
      : stat.isFile()
        ? "file"
        : "other";

    return {
      exists: true,
      kind,
      mtimeMs: stat.mtimeMs,
      size: stat.size,
    };
  } catch (error) {
    if (
      error &&
      typeof error === "object" &&
      "code" in error &&
      error.code === "ENOENT"
    ) {
      return {
        exists: false,
        kind: "other",
        mtimeMs: 0,
        size: 0,
      };
    }

    throw error;
  }
}

function snapshotsAreEqual(
  left: ContentSnapshot | undefined,
  right: ContentSnapshot,
): boolean {
  if (!left) {
    return false;
  }

  return (
    left.exists === right.exists &&
    left.kind === right.kind &&
    left.mtimeMs === right.mtimeMs &&
    left.size === right.size
  );
}

function normalizeContentRelativePath(
  fileName: string | Buffer,
): string | null {
  const relativeFileName = path.normalize(fileName.toString());
  if (
    relativeFileName === "." ||
    relativeFileName.startsWith("..") ||
    path.isAbsolute(relativeFileName)
  ) {
    return null;
  }

  return relativeFileName;
}

function primeContentSnapshots(
  contentDir: string,
  snapshots: Map<string, ContentSnapshot>,
  relativeDir = ".",
): void {
  const absoluteDir =
    relativeDir === "." ? contentDir : path.join(contentDir, relativeDir);
  const entries = fs.readdirSync(absoluteDir, { withFileTypes: true });

  if (relativeDir !== ".") {
    snapshots.set(relativeDir, contentSnapshotFor(contentDir, relativeDir));
  }

  for (const entry of entries) {
    const relativePath = path.join(relativeDir, entry.name);
    snapshots.set(relativePath, contentSnapshotFor(contentDir, relativePath));

    if (entry.isDirectory()) {
      primeContentSnapshots(contentDir, snapshots, relativePath);
    }
  }
}

export function createContentChangeFilter(
  contentDir: string,
): (fileName: string | Buffer) => boolean {
  const trackContentChange = createContentChangeTracker(contentDir);

  return (fileName: string | Buffer): boolean => {
    return trackContentChange(fileName) !== null;
  };
}

export function createContentChangeTracker(
  contentDir: string,
): (fileName: string | Buffer) => ContentChange | null {
  const snapshots = new Map<string, ContentSnapshot>();
  primeContentSnapshots(contentDir, snapshots);

  return (fileName: string | Buffer): ContentChange | null => {
    const relativeFileName = normalizeContentRelativePath(fileName);
    if (!relativeFileName) {
      return null;
    }

    const nextSnapshot = contentSnapshotFor(contentDir, relativeFileName);
    const previousSnapshot = snapshots.get(relativeFileName);

    snapshots.set(relativeFileName, nextSnapshot);

    if (snapshotsAreEqual(previousSnapshot, nextSnapshot)) {
      return null;
    }

    return {
      next: nextSnapshot,
      previous: previousSnapshot,
      relativePath: relativeFileName,
    };
  };
}

export function syncContentChangesToSrc(
  contentDir: string,
  srcDir: string,
  changes: ContentChange[],
): ContentSyncSummary {
  const summary: ContentSyncSummary = {
    copiedFiles: 0,
    needsFullDeploy: false,
    removedFiles: 0,
    reloadTargets: [],
  };

  for (const change of changes) {
    const currentSnapshot = contentSnapshotFor(contentDir, change.relativePath);
    const contentPath = resolveChildPath(
      contentDir,
      change.relativePath,
      "Content path",
    );
    const srcPath = resolveChildPath(
      srcDir,
      change.relativePath,
      "Source path",
    );

    if (currentSnapshot.exists && currentSnapshot.kind === "file") {
      fs.mkdirSync(path.dirname(srcPath), { recursive: true });
      fs.copyFileSync(contentPath, srcPath);
      summary.copiedFiles++;
      summary.reloadTargets.push(change.relativePath);
      continue;
    }

    if (!currentSnapshot.exists && change.previous?.kind === "file") {
      if (fs.existsSync(srcPath) && fs.statSync(srcPath).isFile()) {
        fs.unlinkSync(srcPath);
        summary.removedFiles++;
      }
      continue;
    }

    if (currentSnapshot.exists || change.previous?.kind === "directory") {
      summary.needsFullDeploy = true;
    }
  }

  return summary;
}

async function syncContentChanges(
  changes: ContentChange[],
): Promise<ContentSyncSummary> {
  const config = await loadToolConfig();
  return syncContentChangesToSrc(
    resolveToolPath(config.paths.content),
    resolveToolPath(config.paths.src),
    changes,
  );
}

async function main(): Promise<void> {
  const config = await loadToolConfig();
  currentWatchDebounceMs = config.dev?.watchDebounceMs ?? 1000;

  const contentDir = resolveToolPath(config.paths.content);
  const templatesDir = path.dirname(resolveToolPath(config.paths.template));
  const partialsDir = resolveToolPath(config.paths.partials);
  const rulesFile = resolveToolPath(config.paths.rulesFile);
  const oscalCatalogFile = resolveToolPath(config.paths.oscalCatalogFile);
  const zensicalConfig = resolveToolPath(config.paths.zensicalConfig);

  devReloadTarget = path.join(resolveToolPath(config.paths.src), "index.md");

  const trackContentChange = createContentChangeTracker(contentDir);

  let zensical: ReturnType<typeof spawn> | undefined;
  let stopping = false;
  const startPreview = () => {
    if (stopping || zensical) return;
    const child = spawn(
      zensicalBinary(),
      [
        "serve",
        "-f",
        runtimeConfigPath(config),
        ...process.argv
          .slice(2)
          .filter((arg, index) => !(index === 0 && arg === "--")),
      ],
      {
        cwd: REPO_ROOT,
        stdio: "inherit",
      },
    );
    zensical = child;
    const stopped = () => {
      if (zensical !== child) return;
      zensical = undefined;
      if (!stopping)
        console.error(
          "[dev] preview stopped; watchers remain active. Save a source or config file to retry.",
        );
    };
    child.on("error", (error) => {
      console.error(error);
    });
    child.once("close", stopped);
  };
  onPipelineSuccess = startPreview;
  stopPreviewForDeploy = async () => {
    const child = zensical;
    if (!child) return;
    zensical = undefined;
    await new Promise<void>((resolve) => {
      child.once("close", resolve);
      child.kill("SIGTERM");
    });
  };

  const templateWatcher = watch(
    templatesDir,
    { recursive: true },
    (_eventType, fileName) => {
      if (!fileName || !fileName.endsWith(".hbs")) {
        return;
      }

      schedulePipeline(`template change: ${fileName}`);
    },
  );

  const partialsWatcher =
    partialsDir === templatesDir
      ? null
      : watch(partialsDir, { recursive: true }, (_eventType, fileName) => {
          if (!fileName || !fileName.endsWith(".hbs")) {
            return;
          }

          schedulePipeline(`partial change: ${fileName}`);
        });

  const contentWatcher = watch(
    contentDir,
    { recursive: true },
    (_eventType, fileName) => {
      if (!fileName) {
        return;
      }

      const contentChange = trackContentChange(fileName);
      if (!contentChange) {
        return;
      }

      schedulePipeline(`content change: ${fileName}`, "content", [
        contentChange,
      ]);
    },
  );

  const buildWatcher = watch(path.dirname(BUILD_SCRIPT), (_event, name) => {
    if (name && [path.basename(BUILD_SCRIPT), "build-sources.ts", "rule-downloads.ts", "build-llms.ts", "class-content.ts"].includes(name)) {
      schedulePipeline("generator change");
    }
  });

  const configWatcher = watch(path.dirname(CONFIG_FILE), (_event, name) => {
    if (name?.toString() === path.basename(CONFIG_FILE))
      schedulePipeline("config change", "full");
  });

  // Watch the directory so editor atomic-save replacements do not detach us.
  const navigationWatcher = watch(
    path.dirname(zensicalConfig),
    (_event, name) => {
      if (name?.toString() === path.basename(zensicalConfig)) {
        schedulePipeline("navigation change", "none", [], false);
      }
    },
  );

  const rulesWatcher = watch(path.dirname(rulesFile), (_event, name) => {
    if (name === path.basename(rulesFile) || name === "CHANGELOG.yml") {
      schedulePipeline("rules source change");
    }
  });

  const exporterWatcher = watch(path.join(path.dirname(rulesFile), "tools"), { recursive: true }, (_event, name) => {
    if (name === "export-profile.ts" || name?.startsWith("src/")) schedulePipeline("profile exporter change");
  });
  const schemaWatcher = watch(path.join(path.dirname(rulesFile), "schemas"), () => {
    schedulePipeline("rules schema change");
  });

  const oscalCatalogWatcher = watch(oscalCatalogFile, () => {
    schedulePipeline("OSCAL catalog change");
  });

  const cleanup = () => {
    stopping = true;
    onPipelineSuccess = undefined;
    if (buildTimer) clearTimeout(buildTimer);
    templateWatcher.close();
    partialsWatcher?.close();
    contentWatcher.close();
    buildWatcher.close();
    configWatcher.close();
    navigationWatcher.close();
    rulesWatcher.close();
    exporterWatcher.close();
    schemaWatcher.close();
    oscalCatalogWatcher.close();

    if (zensical && !zensical.killed) {
      zensical.kill("SIGTERM");
    }
  };

  process.on("SIGINT", () => {
    cleanup();
    process.exit(0);
  });

  process.on("SIGTERM", () => {
    cleanup();
    process.exit(0);
  });

  await runPipeline("initial build", {
    regenerate: true,
    contentChanges: [],
    deployMode: "full",
  });
}

if (import.meta.main) {
  main().catch((error) => {
    console.error("[dev] failed to start preview");
    console.error(error);
    process.exit(1);
  });
}
