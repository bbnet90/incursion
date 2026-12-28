"""Incursion in Command Center: says what is installed, and opens or installs the app. Standard library only."""
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import urllib.request

RELEASE = "https://api.github.com/repos/bbnet90/incursion/releases/latest"
FILE = "Incursion-linux.tar.gz"
APP = Path(os.environ.get("XDG_DATA_HOME") or Path.home() / ".local/share") / "tasarim-atolyesi/app"
PROGRAM = APP / "tasarim-atolyesi.py"


def installed():
    """The version of the installed app, "?" for a version before 0.3.2, None without the app."""
    if not PROGRAM.is_file():
        return None
    try:
        with open(APP / "tasarim-atolyesi.html", encoding="utf-8") as page:
            found = re.search(r'<meta name="version" content="([\w.-]{1,20})">', page.read(4096))
    except (OSError, UnicodeDecodeError):
        return None
    return found[1] if found else "?"


def panel():
    version = installed()
    if version is None:
        return {"title": "Incursion", "lines": ["Kurulu değil", "Enter: kur"]}
    extra = "var" if (APP / "remover.js").is_file() else "yok"
    return {"title": "Incursion", "lines": ["Tasarım ve çizim", f"Kurulu sürüm: {version}", f"Arka plan silici: {extra}", "Enter: aç"]}


def fetch(url):
    request = urllib.request.Request(url, headers={"User-Agent": "incursion-installer"})
    return urllib.request.urlopen(request, timeout=30)


def install():
    if sys.platform != "linux" or "com.termux" in os.environ.get("PREFIX", ""):
        print("Bu pencere yalnızca Linux masaüstünde çalışır.\nAndroid uygulaması: https://github.com/bbnet90/incursion/releases/latest")
        return 1
    with fetch(RELEASE) as answer:
        release = json.load(answer)
    asset = next((a for a in release["assets"] if a["name"] == FILE), None)
    digest = (asset or {}).get("digest") or ""
    if not digest.startswith("sha256:"):
        print("Yayında doğrulanabilir bir Linux dosyası yok.")
        return 1
    print(f"Incursion {release['tag_name']} GitHub'dan indirilip yalnızca senin hesabına kurulacak ({asset['size'] / 1e6:.0f} MB).")
    if input("Devam edilsin mi? [e/H] ").strip().lower() not in ("e", "evet", "y", "yes"):
        return 1
    with tempfile.TemporaryDirectory() as folder:
        target, check = Path(folder) / FILE, hashlib.sha256()
        with fetch(asset["browser_download_url"]) as source, open(target, "wb") as out:
            while part := source.read(1 << 20):
                check.update(part)
                out.write(part)
        if check.hexdigest() != digest.removeprefix("sha256:"):
            print("İndirilen dosya bozuk. Hiçbir şey kurulmadı.")
            return 1
        with tarfile.open(target) as packed:
            packed.extractall(folder, filter="data")
        return subprocess.run(["sh", str(Path(folder) / "incursion/linux/install.sh")]).returncode


def start():
    if not (os.environ.get("WAYLAND_DISPLAY") or os.environ.get("DISPLAY")):
        print("Incursion bir pencere açar, burada ekran yok.")
        return 1
    subprocess.Popen([shutil.which("python3", path="/usr/bin") or "python3", str(PROGRAM)], start_new_session=True,
                     stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    print("Incursion açılıyor.")
    return 0


def main():
    if sys.argv[1:] == ["panel"]:
        print(json.dumps(panel(), ensure_ascii=False))
        return 0
    try:
        if installed() is None:
            code = install()
            if code or installed() is None:
                return code or 1
        return start()
    except (OSError, ValueError, KeyError, tarfile.TarError) as error:
        print(f"Olmadı: {error}")
        return 1
    except (EOFError, KeyboardInterrupt):
        return 1


if __name__ == "__main__":
    sys.exit(main())
