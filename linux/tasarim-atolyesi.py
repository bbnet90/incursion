#!/usr/bin/python3
"""Incursion as a normal Linux window: the same page inside GTK and WebKit. No server. Only the AI menu uses the network."""
import base64
import json
import signal
import sys
import time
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
        self.view.connect("notify::title", lambda *_: self.window.set_title(self.view.get_title() or "Incursion"))
        self.view.connect("web-process-terminated", self.on_crash)
        self.view.load_uri(PAGE.as_uri())
        self.crashed = None
        self.closing = False

        self.toasts = Adw.ToastOverlay(child=self.view)
        box = Adw.ToolbarView(content=self.toasts)
        box.add_top_bar(Adw.HeaderBar())
        self.window = Adw.ApplicationWindow(application=self, title="Incursion", content=box)
        self.window.set_default_size(1360, 880)
        self.window.connect("close-request", self.on_close)
        # Logging out or shutting down ends the app this way: save then too.
        GLib.unix_signal_add(GLib.PRIORITY_DEFAULT, signal.SIGTERM, self.window.close)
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

    def on_close(self, window):
        """Keeps the window open until the page has written everything."""
        if self.closing:
            return True
        self.closing = True
        # A page that hangs must not keep the window open for ever.
        limit = GLib.timeout_add_seconds(20, window.destroy)

        def answered(view, result):
            GLib.source_remove(limit)
            try:
                problem = view.call_async_javascript_function_finish(result).to_string()
            except GLib.Error:
                problem = ""  # the page is not there at all (crashed or still loading)
            if problem:
                self.closing = False
                self.ask_close(json.loads(problem))
            else:
                window.destroy()

        self.view.call_async_javascript_function("return window.studio ? await studio.closing() : ''", -1, None, None, None, None, answered)
        return True

    def ask_close(self, words):
        dialog = Adw.AlertDialog(heading=words["title"], body=words["body"], default_response="stay", close_response="stay")
        dialog.add_response("stay", words["stay"])
        dialog.add_response("leave", words["leave"])
        dialog.set_response_appearance("leave", Adw.ResponseAppearance.DESTRUCTIVE)
        dialog.connect("response", lambda _dialog, answer: answer == "leave" and self.window.destroy())
        dialog.present(self.window)

    def on_crash(self, view, _reason):
        """The part that shows the page has crashed: open it again with the last saved design, the second time without."""
        if self.closing:
            return
        now, last = time.monotonic(), self.crashed
        self.crashed = now
        again = last is not None and now - last < 60
        view.load_uri(PAGE.as_uri() + ("#fresh" if again else "#recovered"))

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
        except GLib.Error as error:
            if not error.matches(Gtk.DialogError.quark(), Gtk.DialogError.DISMISSED):
                self.tell(error.message)
            return
        # In the background: a slow USB stick must not freeze the window. hold() lets it finish even if the window closes.
        self.hold()
        target.replace_contents_bytes_async(
            GLib.Bytes.new(data), None, False, Gio.FileCreateFlags.REPLACE_DESTINATION, None, self.written)

    def written(self, target, result):
        try:
            target.replace_contents_finish(result)
            self.tell(target.get_basename() + " ✓")
        except GLib.Error as error:
            self.tell(error.message)
        self.release()

    def tell(self, text):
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
