"""Package the current Chrome extension for the public download route."""
from pathlib import Path
from tempfile import NamedTemporaryFile
from zipfile import ZIP_DEFLATED, ZipFile

SERVER = Path(__file__).resolve().parents[1]
EXTENSION = SERVER.parent / "extension"
TARGET = SERVER / "downloads" / "brandcitelab-chrome.zip"


def build():
    files = sorted([EXTENSION / "manifest.json", EXTENSION / "sidepanel.html",
                    *EXTENSION.glob("*.js"), *EXTENSION.glob("*.css"),
                    *EXTENSION.glob("icons/*.png")])
    with NamedTemporaryFile(dir=TARGET.parent, suffix=".zip", delete=False) as temp:
        with ZipFile(temp, "w", ZIP_DEFLATED) as archive:
            for path in files:
                archive.write(path, path.relative_to(EXTENSION))
    staging = Path(temp.name)
    staging.chmod(0o644)
    staging.replace(TARGET)


if __name__ == "__main__":
    build()
