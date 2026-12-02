"""Shared pieces for filming the Privacy Please hype video: a private X display (Xvfb with openbox), the built Chrome package loaded into Brave Origin
(a browser whose own interface is on screen, not a test build), a stand-in web served under every host name the extension acts on, real mouse
and keyboard input through xdotool, and a screen recorder. Nothing here opens a window on anyone's screen and nothing leaves this computer.

The browser window fills a 3840x2160 screen at device scale 3, so the page sees a 1280x720 window.
Needs Xvfb, openbox, xdotool, ffmpeg, Brave Origin and websocket-client for Python."""
import atexit
import http.server
import json
import os
import random
import signal
import socketserver
import ssl
import subprocess
import tempfile
import threading
import time
import urllib.request

import websocket

W, H, DPR = int(os.environ.get("FILM_W", 3840)), int(os.environ.get("FILM_H", 2160)), int(os.environ.get("FILM_DPR", 3))
SCRATCH = os.environ.get("TMPDIR") or tempfile.gettempdir()
MEDIA = os.path.dirname(os.path.abspath(__file__))
sleep = time.sleep


def free_port():
    for _ in range(200):
        p = random.randint(10000, 65000)
        try:
            s = socketserver.TCPServer(("127.0.0.1", p), http.server.BaseHTTPRequestHandler)
            s.server_close()
            return p
        except OSError:
            continue
    raise RuntimeError("no free port")


# ---------------------------------------------------------------- display
OPENBOX_RC = """<?xml version="1.0"?><openbox_config xmlns="http://openbox.org/3.4/rc"><theme><name>Clearlooks</name></theme>
<applications><application class="*"><decor>no</decor></application></applications></openbox_config>"""


class Xvfb:
    def __init__(self, w=W, h=H):
        self.w, self.h = w, h
        r, wfd = os.pipe()
        self.proc = subprocess.Popen(["Xvfb", "-displayfd", str(wfd), "-screen", "0", f"{w}x{h}x24", "-nolisten", "tcp"],
                                     pass_fds=[wfd], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        os.close(wfd)
        n = b""
        while not n.endswith(b"\n"):
            c = os.read(r, 16)
            if not c:
                raise RuntimeError("Xvfb died")
            n += c
        os.close(r)
        self.display = ":" + n.decode().strip()
        atexit.register(self.stop)
        rc = os.path.join(tempfile.mkdtemp(prefix="ob-", dir=SCRATCH), "rc.xml")
        with open(rc, "w") as f:   # no title bars; every window opens maximised, so the browser fills the 3840x2160 screen
            f.write(OPENBOX_RC)
        self.wm = subprocess.Popen(["openbox", "--config-file", rc], env=self.env(), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        sleep(1.0)

    def env(self):
        e = dict(os.environ)
        e["DISPLAY"] = self.display
        return e

    def stop(self):
        for p in (getattr(self, "wm", None), self.proc):
            if p and p.poll() is None:
                p.terminate()
                try:
                    p.wait(timeout=6)
                except subprocess.TimeoutExpired:
                    p.kill()


# ---------------------------------------------------------------- the made-up web
READING_HOST = "news.example"
# What the extension acts on. Each one is a stand-in page here: the browser never reaches the real site.
ORIGINALS = ["www.youtube.com", "x.com", "www.reddit.com", "www.google.com", "fandom.example"]
FRONT_ENDS = {"breezewiki.example": "BreezeWiki"}   # host -> software; Session.start adds every instance of the built package's table (see front_ends_of)
KINDS = {"youtube.com": "Invidious", "twitter.com": "Nitter", "x.com": "Nitter", "reddit.com": "Redlib", "google.com": "SearXNG"}

PAGE_CSS = """*{box-sizing:border-box;margin:0}body{background:#0a0a0a;color:#e0e0e0;font:16px/1.5 -apple-system,"Segoe UI",Roboto,sans-serif;padding:34px 72px}
small{font:12px Menlo,Consolas,monospace;letter-spacing:2px;color:#8b949e;text-transform:uppercase}h1{font-size:30px;margin:6px 0 18px;color:#fff}
a.item{display:block;border:1px solid #2a2a2a;background:#0f0f0f;border-radius:8px;padding:11px 22px;margin-bottom:10px;color:#fff;text-decoration:none;max-width:680px}
a.item:hover{border-color:#a21e2c}a.item span{display:block;color:#8b949e;font-size:13px;margin-top:2px}
code{display:block;max-width:760px;margin:6px 0 22px;padding:14px 18px;background:#0f0f0f;border:1px solid #2a2a2a;border-radius:8px;font:15px/1.6 Menlo,Consolas,monospace;color:#cfd3d8;overflow-wrap:anywhere}
code b{color:#cc2a36;font-weight:400}p.note{max-width:680px;color:#9aa1a9;margin-bottom:22px}"""

READING_LIST = ("<!doctype html><meta charset=utf-8><title>Reading list</title><style>" + PAGE_CSS + "</style>"
    "<small>Northwind Analytics</small><h1>Reading list</h1>"
    '<a class=item id=yt href="https://www.youtube.com/watch?v=abc123&si=track">Conference talk, recorded<span>youtube.com</span></a>'
    '<a class=item id=x href="https://x.com/northwind/status/1234567890?s=20&t=track">Thread from the product team<span>x.com</span></a>'
    '<a class=item id=reddit href="https://www.reddit.com/r/privacy/comments/1abc23/best_tools/">Discussion: privacy tools<span>reddit.com</span></a>'
    '<a class=item id=search href="https://www.google.com/search?q=privacy+tools">Search: privacy tools<span>google.com</span></a>'
    '<a class=item id=maps href="https://www.google.com/maps/place/Berlin">Map: the Berlin office<span>google.com</span></a>'
    '<a class=item id=wiki href="https://fandom.example/wiki/Game_guide">Wiki: the game guide<span>fandom.example</span></a>')

TRACKED = "https://www.reddit.com/r/privacy/comments/1abc23/best_tools/?utm_source=newsletter&utm_medium=email&utm_campaign=autumn&fbclid=IwAR3x9kQ2m&utm_term=tools"
NEWSLETTER = ("<!doctype html><meta charset=utf-8><title>Weekly digest</title><style>" + PAGE_CSS + "</style>"
    "<small>Northwind Analytics</small><h1>Weekly digest</h1><p class=note>This week: the best privacy tools. The link below is the address as it was sent to you.</p>"
    "<code>https://www.reddit.com/r/privacy/comments/1abc23/best_tools/<b>?utm_source=newsletter&amp;utm_medium=email&amp;utm_campaign=autumn&amp;fbclid=IwAR3x9kQ2m&amp;utm_term=tools</b></code>"
    '<a class=item id=tracked href="' + TRACKED + '">Read the discussion<span>reddit.com</span></a>')

STAND_IN_CSS = """*{box-sizing:border-box;margin:0}body{background:#000;color:#e0e0e0;font:16px/1.5 -apple-system,"Segoe UI",Roboto,sans-serif;padding:96px 72px}
small{font:12px Menlo,Consolas,monospace;letter-spacing:2px;color:#8b949e;text-transform:uppercase}
h1{font:700 44px/1.2 Menlo,Consolas,monospace;color:#fff;margin:14px 0 10px;overflow-wrap:anywhere}p{font:22px Menlo,Consolas,monospace;color:#cc2a36;overflow-wrap:anywhere}
em{display:block;margin-top:48px;font-style:normal;color:#8b949e;font-size:14px}"""


def stand_in(host, path):
    """A plain page that shows the host and the path (with its query) it was asked for, so the address that landed is readable on screen."""
    esc = path.replace("&", "&amp;").replace("<", "&lt;")
    kind = FRONT_ENDS.get(host)
    label, note = ("Front end: " + kind, "A stand-in page for this demo.") if kind else ("Original site", "A stand-in page for this demo. Nothing here is the real site.")
    return ("<!doctype html><meta charset=utf-8><title>%s</title><style>%s</style><small>%s</small><h1>%s</h1><p>%s</p><em>%s</em>"
            % (host, STAND_IN_CSS, label, host, esc, note))


class WebSite:
    """The stand-in web, over https, from one small server in this process on a random 5-digit port of 127.0.0.1: a reading list and a
    newsletter page, a plain stand-in for every original site and every front end. The browser maps every host name it may meet to this one
    server (--host-resolver-rules) and trusts its one key (--ignore-certificate-errors-spki-list), so the address bar shows a normal secure
    page. Every request is kept in `requests` as [time, host, path]."""

    def __init__(self, hosts, dead=(), slow=None):
        import base64
        import hashlib
        d = tempfile.mkdtemp(prefix="cert-", dir=SCRATCH)
        key, crt = os.path.join(d, "k.pem"), os.path.join(d, "c.pem")
        self.hosts = sorted(set(hosts))
        subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", crt, "-days", "2", "-subj", "/CN=" + READING_HOST,
                        "-addext", "subjectAltName=" + ",".join("DNS:" + h for h in self.hosts)], check=True, capture_output=True)
        der = subprocess.run(["openssl", "x509", "-in", crt, "-pubkey", "-noout"], check=True, capture_output=True).stdout
        spki = subprocess.run(["openssl", "pkey", "-pubin", "-outform", "der"], input=der, check=True, capture_output=True).stdout
        self.spki = base64.b64encode(hashlib.sha256(spki).digest()).decode()
        self.requests = []
        self.dead = sorted(set(dead))                 # front ends that do not answer: their name goes to a port nobody listens on, so the connection is refused
        self.slow = dict(slow or {})                  # host -> seconds a front end takes to answer a request that is not a page load (the extension's check before it opens the page)
        self.dead_port = free_port() if self.dead else None
        outer = self

        class Handler(http.server.BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def do_GET(self):
                host = self.headers.get("Host", "").split(":")[0]
                outer.requests.append([round(time.time(), 3), host, self.path])
                if host in outer.slow and self.headers.get("Sec-Fetch-Dest", "") != "document":
                    time.sleep(outer.slow[host])
                if host == READING_HOST and self.path.startswith("/reading"):
                    body = READING_LIST
                elif host == READING_HOST and self.path.startswith("/digest"):
                    body = NEWSLETTER
                elif self.path.startswith("/favicon"):
                    self.send_response(404)
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    return
                else:
                    body = stand_in(host, self.path)
                data = body.encode()
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

        class T(socketserver.ThreadingMixIn, http.server.HTTPServer):
            daemon_threads = True
            allow_reuse_address = True

        self.httpd = None
        for _ in range(200):
            self.port = random.randint(10000, 65000)
            try:
                self.httpd = T(("127.0.0.1", self.port), Handler)
                break
            except OSError:
                continue
        ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        ctx.load_cert_chain(crt, key)
        self.httpd.socket = ctx.wrap_socket(self.httpd.socket, server_side=True)
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()

    @property
    def rule(self):
        return ", ".join(f"MAP {h} 127.0.0.1:{self.dead_port if h in self.dead else self.port}" for h in self.hosts)

    def log(self):
        return list(self.requests)

    def stop(self):
        if self.httpd:
            self.httpd.shutdown()
            self.httpd.server_close()


# ---------------------------------------------------------------- browser
BRAVE = "/usr/bin/brave-origin"
CHROME = "/usr/bin/google-chrome"


def launch(xv, ext, site, profile, netlog=None, download_dir=None, extra=None, size=None, binary=BRAVE, prefs_extra=None, start_url="about:blank"):
    """Brave Origin with the built package loaded, in a window that fills the private display (device scale 3: the page sees
    1280x720). `ext` is the unpacked package folder, optionally followed by a comma and a plain dark browser theme (media/frame-theme).
    The profile is new and empty. `start_url` is the first page, so the browser never opens its own new-tab page. The take runs inside
    `unshare -rn` (see film.sh): the browser is root of its own user namespace there, which is why it runs without its sandbox, and the
    only network it has is the loopback. Returns (process, DevTools port)."""
    port = free_port()
    prefs = {"download": {"default_directory": download_dir, "prompt_for_download": False},
             "savefile": {"default_directory": download_dir}} if download_dir else {}
    prefs.update(prefs_extra or {})
    os.makedirs(os.path.join(profile, "Default"), exist_ok=True)
    with open(os.path.join(profile, "Default", "Preferences"), "w") as f:
        json.dump(prefs, f)
    w, h = size or (xv.w // DPR, xv.h // DPR)
    args = [binary, f"--user-data-dir={profile}"] + ([f"--load-extension={ext}"] if ext else []) + ["--disable-features=DisableLoadExtensionCommandLineSwitch,Translate,MediaRouter",
            "--no-first-run", "--no-default-browser-check", f"--force-device-scale-factor={DPR}", "--font-render-hinting=none", "--disable-lcd-text",
            "--hide-scrollbars", "--window-position=0,0", f"--window-size={w},{h}",
            f"--host-resolver-rules={site.rule}, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1", "--disable-background-networking", "--disable-component-update",
            "--disable-sync", "--no-pings", "--password-store=basic", "--use-mock-keychain", f"--remote-debugging-port={port}", "--remote-allow-origins=*",
            f"--ignore-certificate-errors-spki-list={site.spki}", "--disable-session-crashed-bubble", "--noerrdialogs", "--test-type", "--no-sandbox", start_url]
    if netlog:
        args.append(f"--log-net-log={netlog}")
    args += extra or []
    env = xv.env()   # the browser gets no session bus and a runtime folder of its own, so no portal or keyring of the real desktop is reached
    env["DBUS_SESSION_BUS_ADDRESS"] = "disabled:"
    env["XDG_RUNTIME_DIR"] = tempfile.mkdtemp(prefix="xdg-", dir=SCRATCH)
    env["HOME"] = os.path.dirname(download_dir) if download_dir else env["XDG_RUNTIME_DIR"]
    for k in ("XDG_DOWNLOAD_DIR", "XDG_CONFIG_HOME", "XDG_DATA_HOME"):
        env.pop(k, None)
    env.update({"GDK_SCALE": "3", "GIO_USE_VFS": "local", "GIO_USE_VOLUME_MONITOR": "unix", "GTK_USE_PORTAL": "0"})   # the file chooser: at the screen's scale, none of the real computer's drives listed
    proc = subprocess.Popen(args, env=env, stdout=open(os.path.join(profile, "stdout.log"), "w"), stderr=subprocess.STDOUT, start_new_session=True)
    for _ in range(80):
        try:
            urllib.request.urlopen(f"http://127.0.0.1:{port}/json/version", timeout=1)
            break
        except Exception:
            sleep(0.25)
    else:
        raise RuntimeError("the browser did not start")
    return proc, port


def unpacked_extension_id(path):
    """The id the browser gives an unpacked extension: the first 32 hex digits of the SHA-256 of its folder's path, each digit written as a letter a to p."""
    import hashlib
    return "".join(chr(ord("a") + int(c, 16)) for c in hashlib.sha256(os.path.realpath(path).encode()).hexdigest()[:32])


def stop_browser(proc):
    """Stop the browser this run started: the process group it was started in (the wrapper script, the browser and its helpers)."""
    if proc and proc.poll() is None:
        try:
            os.killpg(proc.pid, signal.SIGTERM)
        except ProcessLookupError:
            return
        try:
            proc.wait(timeout=10)
        except subprocess.TimeoutExpired:
            os.killpg(proc.pid, signal.SIGKILL)


def grab(xv, path, scale=1920):
    """One frame of the whole private display, to look at."""
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "x11grab", "-video_size", f"{xv.w}x{xv.h}", "-i", f"{xv.display}.0", "-frames:v", "1",
                    "-vf", f"scale={scale}:-2", path], env=xv.env(), check=True)


class Target:
    """One browser target (a tab, the side panel) reached over the DevTools port, to read the page and find where things are."""

    def __init__(self, port, match):
        deadline = time.time() + 30
        info = None
        while time.time() < deadline and not info:
            for t in json.load(urllib.request.urlopen(f"http://127.0.0.1:{port}/json/list")):
                if match(t):
                    info = t
                    break
            else:
                sleep(0.3)
        if not info:
            raise RuntimeError("target not found")
        self.info = info
        self.ws = websocket.create_connection(info["webSocketDebuggerUrl"], suppress_origin=True)
        self.n = 0
        self.contexts = {}      # execution contexts the page has told us about, by id (filled once Runtime.enable was sent)
        self.world = None

    def send(self, method, params=None, timeout=30):
        self.n += 1
        self.ws.send(json.dumps({"id": self.n, "method": method, "params": params or {}}))
        self.ws.settimeout(timeout)
        while True:
            r = json.loads(self.ws.recv())
            if r.get("method") == "Runtime.executionContextCreated":
                c = r["params"]["context"]
                self.contexts[c["id"]] = c
            elif r.get("method") == "Runtime.executionContextDestroyed":
                self.contexts.pop(r["params"]["executionContextId"], None)
            if r.get("id") == self.n:
                if "error" in r:
                    raise RuntimeError(f"{method}: {r['error']}")
                return r.get("result", {})

    def js(self, expr, await_promise=True):
        r = self.send("Runtime.evaluate", {"expression": expr, "returnByValue": True, "awaitPromise": await_promise})
        if "exceptionDetails" in r:
            raise RuntimeError(str(r["exceptionDetails"])[:400])
        return r["result"].get("value")

    def close(self):
        try:
            self.ws.close()
        except Exception:
            pass


class BrowserCDP(Target):
    """The browser itself over the DevTools port (not a tab): window sizes and places."""

    def __init__(self, port):
        self.info = json.load(urllib.request.urlopen(f"http://127.0.0.1:{port}/json/version"))
        self.ws = websocket.create_connection(self.info["webSocketDebuggerUrl"], suppress_origin=True)
        self.n = 0
        self.contexts = {}
        self.world = None


def list_targets(port):
    return json.load(urllib.request.urlopen(f"http://127.0.0.1:{port}/json/list"))


# ---------------------------------------------------------------- real input
class Hand:
    """Mouse and keyboard through xdotool. `where` maps a target's CSS pixels to screen pixels (found by moving the real
    pointer over the target and reading where it lands), so every click is a real click at the element's real place."""

    def __init__(self, xv):
        self.xv = xv
        self.x, self.y = xv.w // 2, xv.h // 2
        self.origin = {}

    def xd(self, *args):
        subprocess.run(["xdotool", *[str(a) for a in args]], env=self.xv.env(), check=True)

    def calibrate(self, name, tgt, probe_screen):
        """Learn where a target's top-left corner is on screen: move the pointer to probe_screen (inside the target) and read
        the position the target reports."""
        tgt.js("""(() => { window.__hand = null; addEventListener('mousemove', (e) => { window.__hand = [e.clientX, e.clientY]; }, true); return 1; })()""")
        for dx in (0, 6):
            self.xd("mousemove", probe_screen[0] + dx, probe_screen[1] + dx)
            sleep(0.15)
        got = None
        for _ in range(20):
            got = tgt.js("window.__hand")
            if got and abs(got[0] * DPR - (probe_screen[0] - 0)) < 20000:
                break
            sleep(0.1)
        if not got:
            raise RuntimeError("calibration: the target saw no pointer at " + str(probe_screen))
        ox = (probe_screen[0] + 6) / DPR - got[0]
        oy = (probe_screen[1] + 6) / DPR - got[1]
        self.origin[name] = (ox, oy)
        return ox, oy

    def to_screen(self, name, cx, cy, zoom=1.0):
        """Screen pixels of a point given in a target's CSS pixels. `zoom` is the page zoom of the target (1.5 for 150 percent): its CSS pixel is that much larger."""
        ox, oy = self.origin[name]
        return round((cx * zoom + ox) * DPR), round((cy * zoom + oy) * DPR)

    def move(self, x, y, dur=0.45, steps=None):
        """Glide the real pointer to (x, y) on screen along an eased path."""
        steps = steps or max(8, int(dur * 60))
        x0, y0 = self.x, self.y
        cmd = []
        for i in range(1, steps + 1):
            t = i / steps
            e = t * t * (3 - 2 * t)
            cmd += ["mousemove", round(x0 + (x - x0) * e), round(y0 + (y - y0) * e), "sleep", f"{dur / steps:.4f}"]
        self.xd(*cmd)
        self.x, self.y = x, y

    def click_at(self, x, y, dur=0.45, pause=0.5):
        self.move(x, y, dur)
        sleep(0.12)
        self.xd("click", 1)
        sleep(pause)

    @staticmethod
    def rect(tgt, selector, nth=0):
        """[x, y, width, height] of the nth match, in the target's CSS pixels (None when there is none). A selector that
        starts with `js:` is an expression that returns the element."""
        pick = selector[3:] if selector.startswith("js:") else "document.querySelectorAll(%s)[%d]" % (json.dumps(selector), nth)
        return tgt.js("(async () => { const el = %s; if (!el) return null; const b0 = el.getBoundingClientRect();"
                      " if (b0.top < 0 || b0.bottom > innerHeight) { el.scrollIntoView({ block: 'center' }); await new Promise((r) => setTimeout(r, 450)); }"
                      " const b = el.getBoundingClientRect(); return [b.x, b.y, b.width, b.height]; })()" % pick)

    def point(self, name, tgt, selector, dx=0.5, dy=0.5, nth=0, zoom=1.0):
        r = self.rect(tgt, selector, nth)
        if not r or not r[2]:
            raise RuntimeError("no element " + selector)
        return self.to_screen(name, r[0] + r[2] * dx, r[1] + r[3] * dy, zoom)

    def click(self, name, tgt, selector, dur=0.45, pause=0.5, dx=0.5, dy=0.5, nth=0, zoom=1.0):
        r = self.rect(tgt, selector, nth)    # read before the click: a popup closes itself, and a page may change under it
        if not r or not r[2]:
            raise RuntimeError("no element " + selector)
        x, y = self.to_screen(name, r[0] + r[2] * dx, r[1] + r[3] * dy, zoom)
        self.click_at(x, y, dur, pause)
        return r

    def hover(self, name, tgt, selector, dur=0.45, pause=0.5, nth=0):
        x, y = self.point(name, tgt, selector, nth=nth)
        self.move(x, y, dur)
        sleep(pause)

    def key(self, combo, pause=0.3):
        self.xd("key", "--clearmodifiers", combo)
        sleep(pause)

    def type(self, text, delay=70, pause=0.2):
        self.xd("type", "--delay", delay, "--", text)
        sleep(pause)


# ---------------------------------------------------------------- recorder
class Rec:
    """The whole private display to an H.264 file at 60 fps, with a clock that starts when the recorder does, so a beat's
    time is its time in the file."""

    def __init__(self, xv, path, fps=30):
        self.xv, self.path, self.fps = xv, path, fps
        self.beats = []
        self.rects = {}
        cmd = ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-use_wallclock_as_timestamps", "1", "-f", "x11grab", "-draw_mouse", "1", "-framerate", str(fps),
               "-video_size", f"{xv.w}x{xv.h}", "-i", f"{xv.display}.0", "-c:v", "libx264", "-preset", "ultrafast", "-crf", "16",
               "-pix_fmt", "yuv420p", "-g", "30", "-fps_mode", "cfr", "-r", str(fps), "-threads", "16", path]
        self.p = subprocess.Popen(cmd, env=xv.env(), stdin=subprocess.PIPE)
        self.t0 = time.time()
        for _ in range(300):      # the recorder takes a while to start at this size: nothing is done on camera before it writes
            if os.path.exists(path) and os.path.getsize(path) > 200000:
                break
            sleep(0.05)
        sleep(0.5)

    def mark(self, name, rect=None):
        t = round(time.time() - self.t0, 2)
        self.beats.append([name, t])
        if rect:
            self.rects[name] = rect
        print(f"  beat {t:7.2f}  {name}", flush=True)
        return t

    def stop(self):
        t_q = time.time() - self.t0
        self.p.stdin.write(b"q")
        self.p.stdin.flush()
        self.p.wait(timeout=90)
        dur = float(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", self.path], capture_output=True, text=True).stdout.strip() or 0)
        # the recorder takes a moment to start grabbing, so the file starts later than the clock: a beat's time in the file is its time on the clock minus `offset`
        self.offset = round(t_q - dur, 3)
        with open(os.path.splitext(self.path)[0] + ".json", "w") as f:
            json.dump({"beats": self.beats, "rects": self.rects, "offset": self.offset, "duration": dur}, f, indent=1)
        print(f"recorded {self.path} {os.path.getsize(self.path) / 1e6:.1f} MB", flush=True)


# ---------------------------------------------------------------- what the browser sent
def net_requests(path):
    """Every request the browser started during a run, read from its network log: [epoch seconds, url, initiator, request type]."""
    with open(path) as f:
        raw = f.read()
    try:
        log = json.loads(raw)
    except ValueError:  # a log that was cut off before it was closed
        log = json.loads(raw.rstrip().rstrip(",") + "]}")
    names = {v: k for k, v in log["constants"]["logEventTypes"].items()}
    offset = float(log["constants"]["timeTickOffset"])
    out = []
    for e in log["events"]:
        if names.get(e["type"]) == "URL_REQUEST_START_JOB" and e.get("phase") == 1:
            p = e.get("params", {})
            out.append([(offset + float(e["time"])) / 1000.0, p.get("url", ""), p.get("initiator", ""), p.get("request_type", "")])
    return out



# ---------------------------------------------------------------- windows and words on the screen (DevTools windows, native menus and popups have no DOM here)
def windows(xv):
    """[(window id, x, y, w, h, title)] of the visible top-level windows on the private display."""
    out = []
    ids = subprocess.run(["xdotool", "search", "--onlyvisible", "--name", ""], env=xv.env(), capture_output=True, text=True).stdout.split()
    for i in ids:
        g = subprocess.run(["xdotool", "getwindowgeometry", "--shell", i], env=xv.env(), capture_output=True, text=True).stdout
        d = dict(line.split("=") for line in g.split() if "=" in line)
        nm = subprocess.run(["xdotool", "getwindowname", i], env=xv.env(), capture_output=True, text=True).stdout.strip()
        out.append((i, int(d.get("X", 0)), int(d.get("Y", 0)), int(d.get("WIDTH", 0)), int(d.get("HEIGHT", 0)), nm))
    return out


def find_text(xv, phrase, region=None):
    """Where a phrase is on the private display, as the centre [x, y] of its words in screen pixels, read from a frame with tesseract.
    `region` is (x, y, w, h) to look in. Returns None when the words are not there."""
    d = tempfile.mkdtemp(prefix="ocr-", dir=SCRATCH)
    png = os.path.join(d, "f.png")
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "x11grab", "-video_size", f"{xv.w}x{xv.h}", "-i", f"{xv.display}.0", "-frames:v", "1", png],
                   env=xv.env(), check=True)
    ox = oy = 0
    if region:
        ox, oy, rw, rh = region
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", png, "-vf", f"crop={rw}:{rh}:{ox}:{oy}", os.path.join(d, "c.png")], check=True)
        png = os.path.join(d, "c.png")
    out = subprocess.run(["tesseract", png, "stdout", "--psm", "11", "tsv"], capture_output=True, text=True).stdout.splitlines()
    words = []
    for row in out[1:]:
        c = row.split("\t")
        if len(c) == 12 and c[11].strip():
            words.append((c[11].strip(), int(c[6]), int(c[7]), int(c[8]), int(c[9])))
    want = phrase.lower().split()
    for i in range(len(words)):
        if all(i + k < len(words) and words[i + k][0].lower().strip(".,:;") == want[k].strip(".,:;") for k in range(len(want))):
            ws = words[i:i + len(want)]
            x0, y0 = min(w[1] for w in ws), min(w[2] for w in ws)
            x1, y1 = max(w[1] + w[3] for w in ws), max(w[2] + w[4] for w in ws)
            return [ox + (x0 + x1) // 2, oy + (y0 + y1) // 2]
    return None
