import { spawn } from "node:child_process";
import { rm } from "node:fs/promises";
import path from "node:path";
import { buildLlmExports, runtimeConfigPath } from "./build-llms";
import { buildSources } from "./build-sources";
import { buildMarkdown } from "./build-markdown";
import { REPO_ROOT, loadToolConfig, zensicalBinary } from "./config";
import { deploy } from "./deploy";

function runCommand(command: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: REPO_ROOT,
      stdio: "inherit",
    });

    child.on("error", reject);
    child.on("exit", (code, signal) => {
      if (signal) {
        reject(new Error(`${command} exited from signal ${signal}`));
        return;
      }

      if (code && code !== 0) {
        reject(new Error(`${command} exited with code ${code}`));
        return;
      }

      resolve();
    });
  });
}

async function main(): Promise<void> {
  const zensical = zensicalBinary();
  const config = await loadToolConfig();
  const deploySummary = await deploy({ clearHtml: false });
  console.log(`Files copied: ${deploySummary.copiedFiles}`);
  console.log(`Deploy execution time: ${deploySummary.executionTimeMs}ms`);

  const profiles = await buildSources(config);
  await buildLlmExports(config);
  const buildSummary = await buildMarkdown(config, profiles);
  console.log(`Generated ${buildSummary.artifactCount} markdown files.`);
  for (const artifact of buildSummary.artifacts) {
    console.log(`- ${artifact.relativePath}`);
  }

  await rm(path.join(REPO_ROOT, ".cache"), { recursive: true, force: true });
  await runCommand(zensical, [
    "build",
    "--clean",
    "--strict",
    "-f",
    runtimeConfigPath(config),
  ]);
}

main().catch((error) => {
  console.error("Build failed:", error);
  process.exit(1);
});
