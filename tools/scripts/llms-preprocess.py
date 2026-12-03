"""Select the Markdown export body without changing the HTML page."""
import json
import tomllib
from functools import lru_cache
from html import escape
from pathlib import Path
from urllib.parse import urljoin

TOOLS = Path(__file__).resolve().parents[1]
CONTENT = TOOLS.parent / "content"
with (TOOLS / "config.json").open() as file:
    ZENSICAL_CONFIG = (TOOLS / json.load(file)["paths"]["zensicalConfig"]).resolve()


@lru_cache(maxsize=1)
def agents_url(config_mtime):
    with ZENSICAL_CONFIG.open("rb") as file:
        site_url = tomllib.load(file)["project"]["site_url"]
    return urljoin(site_url, "sources/#agents")


def preprocess(html, output):
    # Zensical exports both guide.md and guide/index.md as guide/index.md.
    directory = Path(output).parent
    if (CONTENT / output).is_file() or (
        directory != Path(".") and (CONTENT / f"{directory}.md").is_file()
    ):
        return html
    agents = escape(agents_url(ZENSICAL_CONFIG.stat().st_mtime_ns), quote=True)
    return f'<p><a href="{agents}">Access the machine-readable FedRAMP rules and instructions for agents.</a></p>'
