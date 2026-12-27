#!/bin/sh
# Installs for the current user only. No password needed. Run again to update.
set -eu
here=$(cd "$(dirname "$0")/.." && pwd)
data=${XDG_DATA_HOME:-$HOME/.local/share}
id=io.github.bbnet90.TasarimAtolyesi
test -f "$here/dist/tasarim-atolyesi.html" || { echo "Run 'npm install' and 'npm run build' first." >&2; exit 1; }
/usr/bin/python3 -c 'import gi; gi.require_version("WebKit", "6.0"); gi.require_version("Adw", "1")' ||
    { echo "Missing packages: python3-gobject webkitgtk6.0 libadwaita" >&2; exit 1; }
install -Dm644 "$here/dist/tasarim-atolyesi.html" "$data/tasarim-atolyesi/app/tasarim-atolyesi.html"
install -Dm755 "$here/linux/tasarim-atolyesi.py" "$data/tasarim-atolyesi/app/tasarim-atolyesi.py"
install -Dm644 "$here/linux/icon.svg" "$data/icons/hicolor/scalable/apps/$id.svg"
mkdir -p "$data/applications"
cat > "$data/applications/$id.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=Design Studio
Name[tr]=Tasarım Atölyesi
Comment=Design with templates, text, photos, shapes and drawing
Comment[tr]=Şablon, yazı, fotoğraf, şekil ve çizimle tasarım yap
Exec=/usr/bin/python3 "$data/tasarim-atolyesi/app/tasarim-atolyesi.py"
Icon=$id
Categories=Graphics;2DGraphics;
Keywords=design;draw;paint;poster;tasarım;çizim;resim;
StartupNotify=true
EOF
update-desktop-database "$data/applications" 2>/dev/null || true
echo "Installed. Look for Design Studio in the app menu."
