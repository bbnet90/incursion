#!/usr/bin/python3
"""Tests the real Linux window (linux/tasarim-atolyesi.py) on a hidden screen, with its own app id and a data folder that is thrown away.
Run: npm run test:window     Needs mutter and dbus-run-session (both come with GNOME)."""
import importlib.util
import json
import os
import signal
import subprocess
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
READY = "while(!document.documentElement.dataset.ready) await new Promise(r=>setTimeout(r,50)); return JSON.stringify(studio.editor.objects.map(o=>o.text??o.kind))"
SHAPE = "studio.editor.add(studio.tools.shapeObject('rect',300,200,{left:100,top:100})); return ''"
PHOTO = """const c=document.createElement('canvas');c.width=5000;c.height=3500;const g=c.getContext('2d'),d=g.createImageData(5000,3500),u=new Uint32Array(d.data.buffer);
let x=7;for(let i=0;i<u.length;i++){x=(x*1103515245+12345)>>>0;u[i]=x|0xff000000}g.putImageData(d,0,0);const b=await new Promise(r=>c.toBlob(r,'image/jpeg',.9)),t=new DataTransfer();
t.items.add(new File([b],'a.jpg',{type:'image/jpeg'}));const h=document.getElementById('photos'),want=studio.editor.objects.length+1;h.files=t.files;h.dispatchEvent(new Event('change',{bubbles:true}));
while(studio.editor.objects.length<want) await new Promise(r=>setTimeout(r,20)); return ''"""


# Each step is a generator: it yields JavaScript (and gets the answer) or a number of seconds to wait.
def close_at_once(app, say):
    say((yield READY))
    yield SHAPE
    app.window.close()


def close_while_writing(app, say):
    say((yield READY))
    yield "const e=studio.editor,t=e.text('x',{left:100,top:400,width:500,fontSize:60}); e.add(t); t.enterEditing(); t.selectAll(); t.insertChars('yarım',undefined,0,1); return ''"
    app.window.close()


def heavy_photos(app, say):
    say((yield READY))
    for _ in range(3):
        yield PHOTO
    app.window.close()


def log_out(app, say):
    say((yield READY))
    yield SHAPE
    os.kill(os.getpid(), signal.SIGTERM)


def crash_twice(app, say):
    yield READY
    for _ in range(2):
        app.view.terminate_web_process()
        yield 2
        say((yield READY))
    app.window.close()


def full_disk(app, say):
    yield READY
    yield "IDBObjectStore.prototype.put=()=>{throw new DOMException('full','QuotaExceededError')}; return ''"
    yield SHAPE
    app.window.close()
    yield 1.5
    say("still open" if app.window.get_visible() else "closed")
    os._exit(0)


def save_files(app, say):
    from gi.repository import Gio
    yield READY
    told = []
    app.tell = told.append
    folder = Path(os.environ["XDG_DATA_HOME"])
    (folder / "locked").mkdir(mode=0o500)

    class Dialog:
        def __init__(self, path): self.path = path
        def save_finish(self, _result): return Gio.File.new_for_path(str(self.path))
    app.save_done(Dialog(folder / "ğüşi & <b>.png"), None, b"abc")
    app.save_done(Dialog(folder / "locked/a.png"), None, b"abc")
    yield 1
    say([(folder / "ğüşi & <b>.png").read_bytes().decode(), sum("✓" in text for text in told), len(told)])
    app.window.close()


STEPS = [  # name, what `say` must report
    (close_at_once, ["[]"]), (close_while_writing, ['["shape"]']), (log_out, ['["shape","yarım"]']),
    (heavy_photos, ['["shape","yarım","shape"]']), (crash_twice, ['["shape","yarım","shape","image","image","image"]', "[]"]),
    (full_disk, ["still open"]), (save_files, [["abc", 1, 2]]),
]


def inside(name):
    """Runs one step in the window of this process."""
    sys.dont_write_bytecode = True
    spec = importlib.util.spec_from_file_location("app", os.environ["APP"])
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    from gi.repository import GLib
    app = module.App()
    app.set_application_id("io.github.bbnet90.TasarimAtolyesi.Test")
    said = []

    def say(what):
        said.append(what)
        print("SAID " + json.dumps(said), flush=True)

    def go(steps, value=None):
        try:
            wish = steps.send(value)
        except StopIteration:
            return
        if isinstance(wish, (int, float)):
            GLib.timeout_add(int(wish * 1000), lambda: go(steps))
            return

        def answered(view, result):
            try:
                answer = view.call_async_javascript_function_finish(result).to_string()
            except GLib.Error as error:
                answer = "ERROR " + error.message
            go(steps, answer)
        app.view.call_async_javascript_function(wish, -1, None, None, None, None, answered)

    def begin():
        if not getattr(app, "view", None) or app.view.is_loading() or not app.view.get_title():
            return True
        go(globals()[name](app, say))
        return False
    GLib.timeout_add(200, begin)
    app.run(["test"])
    print("ENDED", flush=True)


def main():
    failed = 0
    with tempfile.TemporaryDirectory() as folder:
        app = Path(folder, "app")
        app.mkdir()
        for source in ["linux/tasarim-atolyesi.py", "dist/tasarim-atolyesi.html"]:
            (app / Path(source).name).write_bytes((ROOT / source).read_bytes())
        env = {**os.environ, "XDG_DATA_HOME": folder + "/data", "XDG_CACHE_HOME": folder + "/cache", "APP": str(app / "tasarim-atolyesi.py")}
        for step, expected in STEPS:
            began = time.monotonic()
            command = ["timeout", "-k", "5", "60", "dbus-run-session", "--", "mutter", "--headless", "--no-x11", f"--wayland-display=incursion-{os.getpid()}",
                       "--virtual-monitor", "1400x900", "--", sys.executable, __file__, step.__name__]
            out = subprocess.run(command, env=env, capture_output=True, text=True).stdout.splitlines()
            said = json.loads(next((line[5:] for line in reversed(out) if line.startswith("SAID ")), "[]"))
            good = said == expected and (step is full_disk or "ENDED" in out)
            failed += not good
            print(f"{'ok' if good else 'NOT OK'}  {step.__name__}  {time.monotonic() - began:.1f} s" + ("" if good else f"\n    got      {said}\n    expected {expected}"))
    sys.exit(bool(failed))


if __name__ == "__main__":
    inside(sys.argv[1]) if len(sys.argv) > 1 else main()
