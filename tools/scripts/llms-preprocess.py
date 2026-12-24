"""Keep Markdown export links on the selected site, including HTML-only rule pages."""
import json
import re
import tomllib
from functools import lru_cache
from pathlib import Path
from urllib.parse import urljoin, urlsplit

TOOLS = Path(__file__).resolve().parents[1]
with (TOOLS / "config.json").open() as file:
    CONFIG = json.load(file)
ZENSICAL_CONFIG = TOOLS / CONFIG["paths"]["zensicalConfig"]
MANIFEST = TOOLS / CONFIG["paths"]["src"] / CONFIG["generated"]["manifest"]


@lru_cache(maxsize=1)
def html_pages(config_mtime, manifest_mtime):
    with ZENSICAL_CONFIG.open("rb") as file:
        project = tomllib.load(file)["project"]
    site = project["site_url"]
    with MANIFEST.open() as file:
        files = json.load(file)["files"]
    return site, project["extra"]["published_url"], {
        urljoin(site, re.sub(r"(?:/index)?\.md$", "/", name))
        for name in files if name.endswith(".md")
    }


def preprocess(html, output):
    site, published, pages = html_pages(
        ZENSICAL_CONFIG.stat().st_mtime_ns, MANIFEST.stat().st_mtime_ns
    )
    base = urljoin(site, output)

    # Zensical rewrites relative page links to index.md even when the target
    # has no export. Absolute links preserve the HTML URL and its fragment.
    def link(match):
        href = match[1]
        if href.startswith(published):
            return f'href="{site}{href[len(published):]}"'
        target = urljoin(base, href)
        if urlsplit(target)._replace(query="", fragment="").geturl() in pages:
            return f'href="{target}"'
        return match[0]

    # Download commands in the agent guide should fetch the same build.
    html = html.replace(published + "sources/latest/", site + "sources/latest/")
    return re.sub(r'\bhref="([^"]+)"', link, html)
