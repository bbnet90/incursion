#!/usr/bin/python3
"""Design Studio as a normal Linux window: the same page inside GTK and WebKit. No server. Only the AI menu uses the network."""
import base64
import json
import sys
from pathlib import Path

import gi

gi.require_version("Gtk", "4.0")
gi.require_version("Adw", "1")
gi.require_version("WebKit", "6.0")
from gi.repository import Adw, Gdk, Gio, GLib, Gtk, WebKit  # noqa: E402

APP_ID = "io.github.bbnet90.TasarimAtolyesi"
PAGE = Path(__file__).resolve().parent / "tasarim-atolyesi.html"
DATA = Path(GLib.get_user_data_dir()) / "tasarim-atolyesi"


class App(Adw.Application):
    def __init__(self):
        super().__init__(application_id=APP_ID)

    def do_activate(self):
        window = self.get_active_window()
        if window is None:
            window = self.build()
        window.present()

    def build(self):
        # Autosave and settings live here, not in a browser profile.
        session = WebKit.NetworkSession.new(str(DATA), str(DATA / "cache"))
        manager = WebKit.UserContentManager()
        manager.register_script_message_handler("save", None)
        manager.register_script_message_handler("copy", None)
        manager.connect("script-message-received::save", self.on_save)
        manager.connect("script-message-received::copy", self.on_copy)
        self.view = WebKit.WebView(network_session=session, user_content_manager=manager, vexpand=True)
        settings = self.view.get_settings()
        settings.set_enable_developer_extras("--dev" in sys.argv)
        settings.set_allow_file_access_from_file_urls(False)
        self.view.connect("decide-policy", self.on_policy)
        self.view.connect("notify::title", lambda *_: self.window.set_title(self.view.get_title() or "Design Studio"))
        self.view.load_uri(PAGE.as_uri())

        self.toasts = Adw.ToastOverlay(child=self.view)
        box = Adw.ToolbarView(content=self.toasts)
        box.add_top_bar(Adw.HeaderBar())
        self.window = Adw.ApplicationWindow(application=self, title="Design Studio", content=box)
        self.window.set_default_size(1360, 880)
        return self.window

    def on_policy(self, view, decision, kind):
        """Only the app's own page may be shown."""
        if kind == WebKit.PolicyDecisionType.NAVIGATION_ACTION:
            uri = decision.get_navigation_action().get_request().get_uri()
            if uri.split("#")[0] != PAGE.as_uri():
                decision.ignore()
                return True
        elif kind == WebKit.PolicyDecisionType.NEW_WINDOW_ACTION:
            decision.ignore()
            return True
        return False

    def on_save(self, _manager, value):
        try:
            message = json.loads(value.to_string())
            data = base64.b64decode(message["data"], validate=True)
            name = Path(str(message["name"])).name or "design"
        except (ValueError, KeyError, TypeError):
            return
        dialog = Gtk.FileDialog(initial_name=name)
        pictures = GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_PICTURES)
        if pictures:
            dialog.set_initial_folder(Gio.File.new_for_path(pictures))
        dialog.save(self.window, None, self.save_done, data)

    def save_done(self, dialog, result, data):
        try:
            target = dialog.save_finish(result)
        except GLib.Error:
            return  # cancelled
        try:
            target.replace_contents(data, None, False, Gio.FileCreateFlags.REPLACE_DESTINATION, None)
            text = target.get_basename() + " ✓"
        except GLib.Error as error:
            text = error.message
        self.toasts.add_toast(Adw.Toast(title=GLib.markup_escape_text(text)))

    def on_copy(self, _manager, value):
        try:
            data = base64.b64decode(value.to_string(), validate=True)
            texture = Gdk.Texture.new_from_bytes(GLib.Bytes.new(data))
        except (ValueError, GLib.Error):
            return
        self.window.get_clipboard().set(texture)


if __name__ == "__main__":
    sys.exit(App().run([sys.argv[0]]))
