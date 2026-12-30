#!/bin/sh
# Installs for the current user only. Asks before installing a missing system package. Run again to update.
set -eu
here=$(cd "$(dirname "$0")/.." && pwd)
data=${XDG_DATA_HOME:-$HOME/.local/share}
id=io.github.bbnet90.TasarimAtolyesi
test -f "$here/dist/incursion.html" || { echo "Run 'npm install' and 'npm run build' first." >&2; exit 1; }
parts='import gi; gi.require_version("Gtk", "4.0"); gi.require_version("Adw", "1"); gi.require_version("WebKit", "6.0"); from gi.repository import Adw, WebKit'
if ! /usr/bin/python3 -c "$parts" 2>/dev/null; then
    # The names of the packages with the window and its web view (WebKitGTK 6.0)
    if command -v dnf >/dev/null; then get="sudo dnf install python3-gobject webkitgtk6.0 libadwaita"
    elif command -v apt >/dev/null; then get="sudo apt install python3-gi gir1.2-webkit-6.0 gir1.2-adw-1"
    elif command -v pacman >/dev/null; then get="sudo pacman -S --needed python-gobject webkitgtk-6.0 libadwaita"
    elif command -v zypper >/dev/null; then get="sudo zypper install python3-gobject typelib-1_0-WebKit-6_0 typelib-1_0-Adw-1"
    else get=""
    fi
    echo "Incursion needs WebKitGTK 6.0, libadwaita and PyGObject. At least one of them is missing."
    if [ -z "$get" ]; then echo "Install them with the package manager of your system, then run this again." >&2; exit 1; fi
    echo "This command installs them:"; echo "    $get"
    if [ ! -t 0 ]; then echo "Run it, then run this script again." >&2; exit 1; fi
    printf "Run it now? It asks for your password. [y/N] "
    read -r answer
    case $answer in [yYeE]*) $get ;; *) echo "Nothing was installed." >&2; exit 1 ;; esac
    /usr/bin/python3 -c "$parts" 2>/dev/null || { echo "It still cannot be opened. This system may be too old for WebKitGTK 6.0." >&2; exit 1; }
fi
# On the computer the first name of the app stays: saved designs belong to this place.
install -Dm644 "$here/dist/incursion.html" "$data/tasarim-atolyesi/app/tasarim-atolyesi.html"
# The background remover is large: copied only when it is there and has changed.
if [ -f "$here/dist/remover.js" ] && ! cmp -s "$here/dist/remover.js" "$data/tasarim-atolyesi/app/remover.js"; then
    install -Dm644 "$here/dist/remover.js" "$data/tasarim-atolyesi/app/remover.js"
fi
install -Dm755 "$here/linux/incursion.py" "$data/tasarim-atolyesi/app/tasarim-atolyesi.py"
install -Dm644 "$here/docs/design-files.md" "$data/tasarim-atolyesi/app/design-files.md"
install -Dm644 "$here/linux/icon.svg" "$data/icons/hicolor/scalable/apps/$id.svg"
mkdir -p "$data/applications"
cat > "$data/applications/$id.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=Incursion
Comment=Design with templates, text, photos, shapes and drawing
Comment[tr]=Şablon, yazı, fotoğraf, şekil ve çizimle tasarım yap
Exec=/usr/bin/python3 "$data/tasarim-atolyesi/app/tasarim-atolyesi.py"
Icon=$id
Categories=Graphics;2DGraphics;
Keywords=design;studio;atölye;draw;paint;poster;tasarım;çizim;resim;
StartupNotify=true
EOF
update-desktop-database "$data/applications" 2>/dev/null || true
# The command for the terminal. Another program with this name is left alone.
command=$HOME/.local/bin/incursion
if [ -e "$command" ] && ! grep -q tasarim-atolyesi "$command"; then
    echo "$command belongs to another program and was not changed." >&2
else
    mkdir -p "$HOME/.local/bin"
    printf '#!/bin/sh\nexec /usr/bin/python3 "%s" "$@"\n' "$data/tasarim-atolyesi/app/tasarim-atolyesi.py" > "$command"
    chmod 755 "$command"
fi
echo "Installed. Look for Incursion in the app menu, or type: incursion"
