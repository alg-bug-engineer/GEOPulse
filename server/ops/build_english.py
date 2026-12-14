"""Build English UI assets from first-party source, before any user data is rendered."""
import json
import re
from pathlib import Path

SERVER = Path(__file__).resolve().parents[1]
STATIC = SERVER / "static"
CATALOG = json.loads((SERVER / "locales/en.json").read_text())
# HTML text, attribute values, JS string literals and template-literal fragments.
FRAGMENT = re.compile(r"""[^\n<>"'{}`=$]+""")
SOURCES = ("desktop.html", "app.html", "login.html", "share.html", "ext_auth.html",
           "admin_telemetry.html", "admin_pilot.html", "assets/app.js", "assets/api.js")


def translate(match):
    raw = match.group()
    phrase = raw.strip()
    if not re.search("[一-鿿]", phrase):
        return raw
    return raw.replace(phrase, CATALOG[phrase])


def build():
    for name in SOURCES:
        source = (STATIC / name).read_text()
        lines = [line if line.lstrip().startswith(("//", "<!--", "/*"))
                 else FRAGMENT.sub(translate, line) for line in source.splitlines(True)]
        result = "".join(lines).replace('"zh-CN"', '"en-US"')
        result = result.replace("（", " (").replace("）", ")").replace("：", ": ")
        result = result.replace(":${", ": ${")
        if name.endswith(".html"):
            result = result.replace('lang="en-US"', 'lang="en"')
            for asset in ("api.js", "app.js"):
                result = result.replace("/static/assets/" + asset, "/static/en/assets/" + asset)
            for link in ("/", "/docs", "/#pricing", "/privacy", "/refund", "/terms"):
                result = result.replace(f'href="{link}"', f'href="/en{link}"')
        target = STATIC / "en" / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(result)


if __name__ == "__main__":
    build()
