import path from "node:path";
import { resolveToolPath, type RuleType } from "./config";
import type { RulesDocument } from "./build-markdown";

export const publishedProviderClasses: Record<RuleType, string[]> = {
  "20x": ["a", "b", "c"],
  rev5: ["b", "c", "d"],
};

export type ProviderProfile = Pick<RulesDocument, "info" | "FRR"> &
  Partial<Pick<RulesDocument, "KSI" | "CTL">>;

export function exportProfile(rulesFile: string, ...args: ["definitions"] | [RuleType, string]) {
  const script = path.join(path.dirname(resolveToolPath(rulesFile)), "tools/export-profile.ts");
  const result = Bun.spawnSync([process.execPath, script, ...args], {
    stdout: "pipe",
    stderr: "pipe",
  });
  const diagnostic = result.stderr.toString().trim();
  const profile = args.length === 1 ? args[0] : `${args[0]} Class ${args[1]}`;
  if (result.exitCode !== 0)
    throw new Error(`Exporting ${profile} failed (exit ${result.exitCode}): ${diagnostic}`);

  const formatted = result.stdout.toString();
  try {
    return { formatted, data: JSON.parse(formatted) };
  } catch (error) {
    throw new Error(`Invalid JSON exporting ${profile}: ${error}${diagnostic ? "\n" + diagnostic : ""}`);
  }
}
