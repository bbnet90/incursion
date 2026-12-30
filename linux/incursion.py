#!/usr/bin/python3
"""Incursion as a normal Linux window: the same page inside GTK and WebKit. No server. Only the AI menu uses the network."""
import argparse
import base64
import json
import os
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
GUIDE = PAGE.with_name("design-files.md")
READY = "while (!document.documentElement.dataset.ready) await new Promise(r => setTimeout(r, 30));"
KINDS = ["png", "jpg", "webp", "svg", "pdf", "pptx", "json"]
DATA = Path(GLib.get_user_data_dir()) / "tasarim-atolyesi"


class Mistake(Exception):
    """Something the person can correct. The message is shown as it is."""


def photo_type(data):
    for start, kind in [(b"\x89PNG", "png"), (b"\xff\xd8\xff", "jpeg"), (b"GIF8", "gif")]:
        if data.startswith(start):
            return kind
    return "webp" if data[:4] == b"RIFF" and data[8:12] == b"WEBP" else None


def read_design(path):
    """The text of a design file. Photos of a simple design file are put into it: they may only come from its own folder."""
    try:
        text = Path(path).read_text(encoding="utf-8")
        design = json.loads(text)
    except OSError as error:
        raise Mistake(f"{path}: {error.strerror}") from None
    except UnicodeDecodeError:
        raise Mistake(f"{path}: not a text file") from None
    except (ValueError, RecursionError) as error:
        raise Mistake(f"{path}: not a JSON file: {error}") from None
    if not isinstance(design, dict) or "app" in design:
        return text
    folder = Path(path).resolve().parent
    pages = design["pages"] if isinstance(design.get("pages"), list) else [design]
    for page in pages:
        for item in (page.get("items") if isinstance(page, dict) and isinstance(page.get("items"), list) else []):
            source = item.get("src") if isinstance(item, dict) and item.get("type") == "photo" else None
            if not isinstance(source, str) or source.startswith("data:"):
                continue
            photo = (folder / source).resolve()
            if not photo.is_relative_to(folder):
                raise Mistake(f"{source}: photos must be in the folder of the design file")
            try:
                data = photo.read_bytes()
            except OSError as error:
                raise Mistake(f"{source}: {error.strerror}") from None
            kind = photo_type(data)
            if not kind:
                raise Mistake(f"{source}: not a PNG, JPG, WebP or GIF photo")
            item["src"] = f"data:image/{kind};base64,{base64.b64encode(data).decode()}"
    return json.dumps(design)


def convert(path, wanted, scale, transparent):
    """Turns a design file into finished files without a window. Saved designs are neither read nor changed."""
    text = read_design(path)
    view = WebKit.WebView(network_session=WebKit.NetworkSession.new_ephemeral())
    loop = GLib.MainLoop()
    answers, problem = {}, []

    def stop(words):
        problem.append(words)
        loop.quit()

    def ask(left):
        if not left:
            return loop.quit()
        kind = left[0]
        values = GLib.Variant("a{sv}", {"text": GLib.Variant("s", text), "kind": GLib.Variant("s", kind),
                                        "scale": GLib.Variant("d", scale), "transparent": GLib.Variant("d", transparent)})

        def answered(_view, result):
            try:
                answers[kind] = json.loads(view.call_async_javascript_function_finish(result).to_string())
            except GLib.Error as error:
                return stop(error.message)
            if "problem" in answers[kind]:
                return stop(answers[kind]["problem"])
            ask(left[1:])
        view.call_async_javascript_function(READY + "return await studio.convert(text, kind, scale, transparent > 0)", -1, values, None, None, None, answered)

    view.connect("load-changed", lambda _view, event: event == WebKit.LoadEvent.FINISHED and ask(list(wanted)))
    view.connect("web-process-terminated", lambda *_: stop("the drawing engine stopped"))
    GLib.timeout_add_seconds(180, stop, "it took longer than 3 minutes")
    view.load_uri(PAGE.as_uri())
    loop.run()
    if problem:
        raise Mistake(f"{path}: {problem[0]}")
    for note in next(iter(answers.values()))["notes"]:
        print("note: " + note, file=sys.stderr)
    for kind, target in wanted.items():
        files = answers[kind]["files"]
        for number, data in enumerate(files, 1):
            place = target if len(files) == 1 else target.with_stem(f"{target.stem}-{number}")
            try:
                place.write_bytes(base64.b64decode(data))
            except OSError as error:
                raise Mistake(f"{place}: {error.strerror}") from None
            print(place)


class App(Adw.Application):
    def __init__(self):
        super().__init__(application_id=APP_ID, flags=Gio.ApplicationFlags.HANDLES_OPEN)

    def do_open(self, files, _count, _hint):
        self.activate()
        for file in files:
            self.open_file(file.get_path())

    def open_file(self, path):
        try:
            text = read_design(path)
        except (Mistake, TypeError) as error:
            return self.tell(str(error))

        def answered(view, result):
            try:
                view.call_async_javascript_function_finish(result)
            except GLib.Error as error:
                self.tell(error.message)
        values = GLib.Variant("a{sv}", {"text": GLib.Variant("s", text)})

        def ask():
            self.view.call_async_javascript_function(READY + "return await studio.openText(text)", -1, values, None, None, None, answered)
        if not self.view.is_loading():
            return ask()

        def loaded(view, event):
            if event == WebKit.LoadEvent.FINISHED:
                view.disconnect(waiting)
                ask()
        waiting = self.view.connect("load-changed", loaded)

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
        # WebKit takes the two buttons at the side of a mouse for a left button that is never let go. Here they move the view.
        # GTK's own gestures get no movement for these two, so the plain events are read.
        self.dragged = None
        mouse = Gtk.EventControllerLegacy(propagation_phase=Gtk.PropagationPhase.CAPTURE)
        mouse.connect("event", self.on_mouse)
        self.view.add_controller(mouse)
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

    def on_mouse(self, controller, _event):
        event = controller.get_current_event()  # the one passed along is always empty in Python
        if event is None:
            return False
        kind = event.get_event_type()
        if kind in (Gdk.EventType.BUTTON_PRESS, Gdk.EventType.BUTTON_RELEASE) and event.get_button() in (8, 9):
            _known, x, y = event.get_position()
            self.dragged = (x, y) if kind == Gdk.EventType.BUTTON_PRESS else None
            return True
        if kind != Gdk.EventType.MOTION_NOTIFY or not self.dragged:
            return False
        _known, x, y = event.get_position()
        dx, dy = x - self.dragged[0], y - self.dragged[1]
        self.dragged = (x, y)
        self.view.evaluate_javascript(f"window.studio?.editor.panBy({dx:.2f}, {dy:.2f})", -1, None, None, None, None)
        return True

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


def main():
    parser = argparse.ArgumentParser(
        prog="incursion", description="Opens Incursion, or turns a design file into finished files without opening a window.",
        epilog="Several pages become several pictures: poster-1.png, poster-2.png. How to write a design file: incursion --guide")
    parser.add_argument("file", nargs="?", help="a project file or a simple design file (.json)")
    for kind in KINDS:
        parser.add_argument("--" + kind, metavar="FILE", type=Path, help="a project the app can open and edit" if kind == "json" else f"write a {kind.upper()} file")
    parser.add_argument("--scale", type=float, default=1, help="size of the PNG, JPG and WebP pictures, from 0.1 to 4 (normal: 1)")
    parser.add_argument("--transparent", action="store_true", help="PNG, WebP and SVG without the page colour")
    parser.add_argument("--guide", action="store_true", help="show how to write a design file")
    parser.add_argument("--dev", action="store_true", help=argparse.SUPPRESS)
    options = parser.parse_args()
    if options.guide:
        print(GUIDE.read_text(encoding="utf-8"))
        return 0
    wanted = {kind: getattr(options, kind) for kind in KINDS if getattr(options, kind)}
    if not options.file and wanted:
        parser.error("which design file?")
    if not 0.1 <= options.scale <= 4:
        parser.error("--scale must be from 0.1 to 4")
    if not Gtk.init_check():
        print("incursion: no screen found. It needs a desktop session, also for pictures.", file=sys.stderr)
        return 1
    try:
        if wanted:
            if any(target.exists() and target.samefile(options.file) for target in wanted.values() if Path(options.file).exists()):
                raise Mistake("the result would replace the design file itself: choose another name")
            convert(options.file, wanted, options.scale, options.transparent)
            return 0
        if options.file:
            read_design(options.file)  # says at once in the terminal what is wrong
    except Mistake as error:
        print(f"incursion: {error}", file=sys.stderr)
        return 1
    return App().run([sys.argv[0], *([os.path.abspath(options.file)] if options.file else [])])


if __name__ == "__main__":
    sys.exit(main())
