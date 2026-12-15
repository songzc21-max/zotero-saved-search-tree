"""Build a reproducible, dependency-free Zotero extension."""
import json
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parent
SOURCE = ROOT / "plugin"


def build():
    manifest = json.loads((SOURCE / "manifest.json").read_text("utf-8"))
    output = ROOT / "dist" / f"saved-search-tree-{manifest['version']}.xpi"
    output.parent.mkdir(exist_ok=True)
    with ZipFile(output, "w") as archive:
        for name in ("manifest.json", "bootstrap.js", "layout.js"):
            archive.writestr(ZipInfo(name), (SOURCE / name).read_bytes(), ZIP_DEFLATED)
    with ZipFile(output) as archive:
        assert archive.testzip() is None
    return output


if __name__ == "__main__":
    print(build())
