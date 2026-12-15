"""Prepare a separate Zotero profile with a test driver and the production XPI."""
import json
from pathlib import Path
import shutil
import sys
import uuid
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from build import build

tmp = ROOT / ".dev"
tmp.mkdir(exist_ok=True)
work = tmp / ("smoke-" + uuid.uuid4().hex[:10])
profile = work / "profile"
extensions = profile / "extensions"
extensions.mkdir(parents=True)
data = work / "data"
data.mkdir()
manifest = json.loads((ROOT / "plugin/manifest.json").read_text("utf-8"))
settings = manifest["applications"]["zotero"]
shutil.copyfile(build(), extensions / (settings["id"] + ".xpi"))
settings["id"] = "smoke-driver@local.zotero"
manifest["name"] = "Isolated integration test"
with ZipFile(extensions / (settings["id"] + ".xpi"), "w") as archive:
    archive.writestr("manifest.json", json.dumps(manifest))
    code = (ROOT / "tests/driver.js").read_text("utf-8")
    archive.writestr("bootstrap.js", "const expected = " + json.dumps(str(data)) + ";\n" + code)

prefs = {
    "extensions.zotero.useDataDir": True,
    "extensions.zotero.dataDir": str(data),
    "extensions.zotero.httpServer.enabled": False,
    "extensions.zotero.firstRun2": False,
    "extensions.zotero.firstRunGuidance": False,
    "extensions.zotero.sync.autoSync": False,
    "extensions.zotero.automaticScraperUpdates": False,
    "extensions.zoteroWinWordIntegration.skipInstallation": True,
    "extensions.zoteroOpenOfficeIntegration.skipInstallation": True,
    "extensions.autoDisableScopes": 0,
    "extensions.enabledScopes": 15,
    "extensions.startupScanScopes": 15,
    "extensions.logging.enabled": True,
    "extensions.sideloadScopes": 1,
    "extensions.update.enabled": False,
    "app.update.auto": False,
    "browser.shell.checkDefaultBrowser": False,
}
(profile / "user.js").write_text("".join(
    f'user_pref("{k}", {json.dumps(v)});\n' for k, v in prefs.items()), "utf-8")
print(work)
