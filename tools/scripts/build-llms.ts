import path from "node:path";
import { parse } from "smol-toml";
import { resolveToolPath, type ToolConfig } from "./config";
import { navigationPages } from "./search-exclusions";
import { writeIfChanged } from "./write-if-changed";

function pageUrl(source: URL): URL {
  const url = new URL(source);
  url.pathname = url.pathname
    .replace(/\/index\.md$/, "/")
    .replace(/\.md$/, "/");
  return url;
}

function cleanMarkup(text: string): string {
  return (
    text
      .replace(
        /<div class="grid cards" markdown>|<\/div>|<span data-row-date="[^"]+" hidden><\/span>/g,
        "",
      )
      .replace(/\{\s*(?:data-preview|\.md-button[^}]*)\s*\}/g, "")
      // These icons encode the relative ratings in the class comparison table.
      .replace(/:material-star-box-outline:\{[^}]*\}/g, "★")
      .replace(/:lucide-circle-dollar-sign:\{[^}]*\}/g, "$")
      .replace(
        /:(?:lucide|material|octicons|fontawesome)-[\w-]+:(?:\{[^}]*\})? ?/g,
        "",
      )
  );
}

export function narrativeMarkdown(
  body: string,
  source: URL,
  page: URL,
  site: { published: string; current: string },
): string {
  // Keep download commands on the selected site. Preserve other code verbatim.
  let fence = "";
  return body
    .replaceAll(
      site.published + "sources/latest/",
      site.current + "sources/latest/",
    )
    .split("\n")
    .map((line) => {
      const marker = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
      if (fence) {
        if (marker?.startsWith(fence) && line.trim() === marker) fence = "";
        return line;
      }
      if (marker) {
        fence = marker;
        return line;
      }
      return line
        .split(/(`+[^`]*`+)/g)
        .map((part, index) =>
          index % 2
            ? part
            : cleanMarkup(part).replace(
                /\]\((<?)([^\s)<>]+)(>?)(\)\{ type="text\/markdown" \})?/g,
                (match, open, target, close, markdownExport) => {
                  if (target.startsWith(site.published))
                    return match.replace(site.published, site.current);
                  if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(target))
                    return match;
                  const doc = new URL(
                    target,
                    /^[?#]/.test(target) ? page : source,
                  );
                  const url = /\.md$/.test(doc.pathname) ? pageUrl(doc) : doc;
                  if (markdownExport) {
                    url.pathname += "index.md";
                    return `](${open}${url.href}${close})`;
                  }
                  return `](${open}${url.href}${close}`;
                },
              ),
        )
        .join("");
    })
    .join("\n");
}

export function runtimeConfigPath(config: ToolConfig): string {
  // Keep the same project root for docs, overrides, and social layout paths.
  return path.join(
    path.dirname(resolveToolPath(config.paths.zensicalConfig)),
    ".zensical-llms.toml",
  );
}

function description(markdown: string, name: string): string {
  const yaml = /^---\r?\n([\s\S]*?)\r?\n---/.exec(markdown)?.[1];
  const meta = Bun.YAML.parse(yaml ?? "") as { description?: string } | null;
  if (typeof meta?.description !== "string" || !meta.description.trim())
    throw new Error(`Missing page description in ${name}`);
  return meta.description.trim();
}

export async function buildLlmExports(config: ToolConfig): Promise<void> {
  const content = resolveToolPath(config.paths.content);
  const src = resolveToolPath(config.paths.src);
  const file = "llms-full.txt";
  if (await Bun.file(path.join(content, file)).exists())
    throw new Error(`Generated corpus collides with manual content: ${file}`);

  const toml = await Bun.file(
    resolveToolPath(config.paths.zensicalConfig),
  ).text();
  const project = parse(toml).project as {
    site_url: string;
    nav: unknown;
    extra: { published_url: string; llm_sections: Record<string, string[]> };
  };
  const site = {
    published: project.extra.published_url,
    current: project.site_url,
  };
  const sections: string[] = [];
  const descriptions = new Map<string, string>();
  const files = Array.from(
    new Bun.Glob("**/*.md").scanSync({ cwd: content }),
  ).sort();
  for (const name of files) {
    const source = new URL(name, project.site_url);
    const page = pageUrl(source);
    const raw = await Bun.file(path.join(content, name)).text();
    descriptions.set(name, description(raw, name));
    const body = raw
      .replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, "")
      .replace(/<!--[\s\S]*?-->/g, "")
      .trim();
    const title = /^#\s+(.+)$/m.exec(body)?.[1] ?? name;
    sections.push(
      `Source: content/${name}\nTitle: ${title}\nURL: ${page.href}\n\n${narrativeMarkdown(body, source, page, site)}`,
    );
  }
  // Zensical requires explicit descriptions on section entries. Only the
  // download index joins the narratives, and only in the page index.
  const latest = "sources/rules.md";
  descriptions.set(
    latest,
    description(await Bun.file(path.join(src, latest)).text(), latest),
  );
  const pages = new Set([
    ...navigationPages(project.nav),
    ...descriptions.keys(),
  ]);
  const settings = [
    toml.replaceAll("{{site_url}}", project.site_url),
    "[project.plugins.llmstxt.sections]",
  ];
  for (const [title, roots] of Object.entries(project.extra.llm_sections)) {
    settings.push(`${JSON.stringify(title)} = [`);
    for (const name of pages) {
      const summary = descriptions.get(name);
      const root = name.includes("/") ? name.split("/")[0]! : "";
      if (!summary || !roots.includes(root)) continue;
      settings.push(
        `  { ${JSON.stringify(name)} = ${JSON.stringify(summary)} },`,
      );
      descriptions.delete(name);
    }
    settings.push("]");
  }
  if (descriptions.size)
    throw new Error(
      `Missing llm_sections mapping for ${[...descriptions.keys()].join(", ")}`,
    );
  await writeIfChanged(runtimeConfigPath(config), settings.join("\n") + "\n");
  await writeIfChanged(
    path.join(src, file),
    sections.join("\n\n---\n\n") + "\n",
  );
}
