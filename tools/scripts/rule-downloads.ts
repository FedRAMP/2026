import path from "node:path";
import { get_encoding } from "tiktoken";
import type { RuleType } from "./config";
import type { ProviderProfile } from "./profile-export";

const tokenizer = get_encoding("o200k_base");

function downloadFile(filename: string, contents: string) {
  const size = (Buffer.byteLength(contents, "utf8") / 1024).toLocaleString("en-US", {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
  const tokens = Math.round(tokenizer.encode_ordinary(contents).length / 1000);
  return { filename, contents, details: `(${size} KiB, ~${tokens}k tokens)` };
}

export function ruleDownloads(name: string, data: unknown, formatted: string) {
  const stem = `fedramp-${name}`;
  return {
    formatted: downloadFile(`${stem}.json`, formatted),
    minified: downloadFile(`${stem}-min.json`, JSON.stringify(data)),
  };
}

export function providerDownload(type: RuleType, key: string, data: ProviderProfile, formatted: string) {
  return {
    type: type === "rev5" ? "Rev5" : "20x",
    className: key.toUpperCase(),
    data,
    downloads: ruleDownloads(`providers-${type}-class-${key.toLowerCase()}-rules`, data, formatted),
  };
}

export type ProviderDownload = ReturnType<typeof providerDownload>;

export function downloadCells(downloads: ReturnType<typeof ruleDownloads>, page: string) {
  function link(label: string, file: typeof downloads.formatted) {
    const href = path.posix.relative(path.posix.dirname(page), `sources/latest/${file.filename}`);
    return `[${label}](${href}) ${file.details}`;
  }
  return `${link("JSON", downloads.formatted)} | ${link("Minified", downloads.minified)}`;
}

export function providerTable(profiles: ProviderDownload[], page: string) {
  return [
    "| Certification type | Class | Formatted | Minified |",
    "| --- | --- | --- | --- |",
    ...profiles.map(({ type, className, downloads }) =>
      `| ${type} | ${className} | ${downloadCells(downloads, page)} |`
    ),
  ].join("\n");
}
