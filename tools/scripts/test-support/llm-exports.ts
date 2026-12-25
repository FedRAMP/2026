import { expect } from "bun:test";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { sources } from "./sources";
import { mainHtml } from "./source-contract";
import { resolveToolPath } from "../config";

function exportPath(name: string) {
  return path.posix.basename(name) === "index.md"
    ? name
    : name.replace(/\.md$/, "/index.md");
}

// Compare the narrative text independently of UI markup and relocated links.
function prose(text: string) {
  return text
    .replace(/\]\(<?[^\s)<>]+>?/g, "](")
    .replace(/<\/?div[^>]*>|<span data-row-date=[^>]+><\/span>/g, "")
    .replace(
      /:(?:material|fontawesome|lucide|octicons)-[\w-]+:|[★$]+(?=\s*\|)/g,
      "",
    )
    .replace(/\{\s*(?:data-preview|type="text\/markdown"|\.(?:lg|xl|md-button))[^}]*\}/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function frontmatterDescription(text: string) {
  const header = text.split(/^---\s*$/m)[1]!;
  return (Bun.YAML.parse(header) as { description: string }).description;
}

export async function assertLlmExports(output: string[], latest: string) {
  const { config, content, navigation, rules } = await sources();
  const project = navigation.project as {
    site_url: string;
    site_description: string;
    extra: { published_url: string; llm_sections: Record<string, string[]> };
  };
  const site = project.site_url;
  const published = project.extra.published_url;
  const read = (name: string) =>
    readFile(path.join(resolveToolPath(config.paths.html), name), "utf8");
  const narratives = [...content.keys()]
    .filter((name) => name.endsWith(".md"))
    .sort();
  const corpus = await read("llms-full.txt");
  const entries = corpus.trimEnd().split(/\n\n---\n\n(?=Source: content\/)/);
  expect(entries.map((entry) => entry.split("\n", 1)[0])).toEqual(
    narratives.map((name) => `Source: content/${name}`),
  );
  expect(corpus).not.toMatch(
    /<div class="grid cards"|:lucide-|\{\s*data-preview/,
  );
  for (const [i, name] of narratives.entries()) {
    const source = content
      .get(name)!
      .toString()
      .replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, "")
      .replace(/<!--[\s\S]*?-->/g, "")
      .trim();
    const body = entries[i]!.split("\n").slice(4).join("\n");
    const expected = source.replaceAll(
      published + "sources/latest/",
      site + "sources/latest/",
    );
    expect(prose(body), name).toBe(prose(expected));
  }

  const index = await read("llms.txt");
  const guide = await read("sources/index.md");
  const guidePath = "sources/index.html";
  const guideHtml = await read(guidePath);
  const guideBody = mainHtml(guideHtml);
  const manifest = "sources/latest/manifest.json";
  for (const link of [exportPath(latest), manifest, "llms.txt", "llms-full.txt"]) {
    const href = path.posix.relative(path.posix.dirname(guidePath), link);
    expect(guideBody).toContain(`href="${href}"`);
  }
  const header = index.split(/^## /m)[0]!;
  for (const link of [exportPath(latest), manifest]) {
    expect(header).toContain(`](${site}${link})`);
    expect(guide).toContain(`](<${site}${link}>)`);
    expect(corpus).toContain(`](${site}${link})`);
  }
  if (site !== published) {
    for (const page of [guide, guideHtml, index, corpus]) {
      expect(page).not.toContain(published + "sources/latest/");
    }
  }
  expect(header).toContain(`](${site}llms-full.txt)`);
  for (const [, href] of index.matchAll(/\]\(<?([^\s)>]+)>?\)/g)) {
    expect(href).toStartWith(site);
    expect(output).toContain(href!.slice(site.length).split("#")[0]!);
  }
  expect([...index.matchAll(/^## (.+)$/gm)].map((m) => m[1])).toEqual(
    Object.keys(project.extra.llm_sections),
  );
  const items = [...index.matchAll(/^- .*?\]\(<([^>]+)>\): (.+)$/gm)];
  const pages = [...narratives, latest];
  const exports = pages.map(exportPath).sort();
  expect(output.filter((file) => file.endsWith(".md")).sort()).toEqual(exports);
  expect(items.map((m) => m[1]).sort()).toEqual(
    exports.map((out) => site + out),
  );

  const stub =
    "Access the machine-readable FedRAMP rules and instructions for agents.";
  expect(index).not.toContain(stub);
  expect(corpus).not.toContain(stub);
  const descriptions = new Map<string, string>();
  for (const name of pages) {
    const out = exportPath(name);
    const markdown = await read(out);
    expect(markdown, name).not.toContain(stub);
    for (const [, link] of markdown.matchAll(/\]\(<([^>]+)>\)/g)) {
      if (site !== published) expect(link, name).not.toStartWith(published);
      if (!link!.startsWith(site)) continue;
      const file = link!.slice(site.length).split(/[?#]/)[0]!;
      if (file.endsWith(".md")) expect(exports, name).toContain(file);
    }
    const source =
      content.get(name)?.toString() ??
      (await readFile(
        path.join(resolveToolPath(config.paths.src), name),
        "utf8",
      ));
    const description = frontmatterDescription(source);
    if (content.has(name)) {
      expect(description.length, name).toBeGreaterThanOrEqual(120);
      expect(description.length, name).toBeLessThanOrEqual(160);
      expect(description, name).not.toMatch(/[`*<>\[\]\n]/);
      const title = source.match(/^# (.+)$/m)![1];
      expect(markdown, name).toContain(title!);
      expect(corpus).toContain(`Source: content/${name}\nTitle: ${title}\n`);
    }
    expect(items.find((m) => m[1] === site + out)?.[2], name).toBe(description);
    descriptions.set(out, description);
  }

  const seen = new Set<string>();
  const release = `${rules.info!.meta!.baseline}.v${rules.info!.version}`;
  for (const file of output.filter((name) => name.endsWith(".html"))) {
    const html = await read(file);
    if (site !== published)
      expect(html, file).not.toContain(`href="${published}`);
    const head = html.split("</head>", 1)[0]!;
    const mirror = file.replace(/\.html$/, ".md");
    const description = head.match(
      /<meta name="description" content="([^"]+)"/,
    )?.[1];
    expect(description, file).toBeTruthy();
    expect(description, file).not.toBe(project.site_description);
    expect(seen.has(description!), file).toBeFalse();
    seen.add(description!);
    expect(head.includes('type="text/markdown"'), file).toBe(
      descriptions.has(mirror),
    );
    if (descriptions.has(mirror)) {
      expect(description, file).toBe(Bun.escapeHTML(descriptions.get(mirror)!));
    } else if (file.endsWith("/index.html")) {
      expect(description, file).toContain(release);
    }
  }
}
