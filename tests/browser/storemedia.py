#!/usr/bin/env python3
"""Raw frames and screen recordings of the built Chrome extension, for the store images and the README clips.

  DISPLAY=:231 python3 tests/browser/storemedia.py stills build/chrome OUTDIR
  DISPLAY=:231 python3 tests/browser/storemedia.py takes  build/chrome OUTDIR     (the display must be 1000x624)

Run it on a display of its own (a private Xvfb), never on a screen anyone is using. Chromium is the real browser with the
unpacked extension loaded; every request goes to the local MockWeb proxy, so nothing leaves the machine and the pages the
browser lands on are stand-ins made here (a reading list, and a plain page for each front end that shows its host and path).

stills writes OUTDIR/<name>.png at twice the page size:
  check      the check page for a YouTube address (2560x1400; the others are 2560x1258)
  options    Options, at the YouTube card
  access     Options, at the Genius card that asks for permission
  update     Options with the note a Chrome user sees after updating from 1.0.x
  popup      the popup
  setup      the page a new install opens
  failover   the page that waits for a slow front end, with "Try another" and "Open the original"
  custom     Options, at the custom redirects
takes writes OUTDIR/<name>.mp4 with a real mouse pointer (xdotool) and ffmpeg recording the display:
  redirect   two links on a reading list open on front ends, with the tracking parameters gone
  check      an address typed on the check page, and what it says
  options    another way of choosing an instance, saved in Options
  failover   a link whose front end is slow, "Try another", and the next front end opening

The front ends in the pictures are the first instance of each site in the built extension's own table (js/core.js), read when the
script starts, so the pictures follow the defaults of the version they are taken from.
"""
import json
import os
import subprocess
import sys
import tempfile
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from mockweb import MockWeb  # noqa: E402

W, H = 1000, 624

READING_LIST = """<!doctype html><meta charset=utf-8><title>Reading list</title><style>
*{box-sizing:border-box;margin:0}body{background:#0a0a0a;color:#e0e0e0;font:16px/1.5 -apple-system,"Segoe UI",Roboto,sans-serif;padding:64px 72px}
small{font:12px Menlo,Consolas,monospace;letter-spacing:2px;color:#8b949e;text-transform:uppercase}h1{font-size:30px;margin:10px 0 32px;color:#fff}
a{display:block;border:1px solid #2a2a2a;background:#0f0f0f;border-radius:8px;padding:18px 22px;margin-bottom:14px;color:#fff;text-decoration:none;max-width:640px}
a:hover{border-color:#a21e2c}a span{display:block;color:#8b949e;font-size:13px;margin-top:2px}</style>
<small>Northwind Analytics</small><h1>Reading list</h1>
<a id=yt href="https://www.youtube.com/watch?v=abc123&si=track">Conference talk, recorded<span>youtube.com</span></a>
<a id=reddit href="https://www.reddit.com/r/privacy/?utm_source=share">Discussion thread<span>reddit.com</span></a>
<a id=search href="https://www.google.com/search?q=privacy+tools&gclid=zzz">Search: privacy tools<span>google.com</span></a>"""


def front_end(host, path):
    return f"""<!doctype html><meta charset=utf-8><title>{host}</title><style>
*{{box-sizing:border-box;margin:0}}body{{background:#000;color:#e0e0e0;font:16px/1.5 -apple-system,"Segoe UI",Roboto,sans-serif;padding:96px 72px}}
small{{font:12px Menlo,Consolas,monospace;letter-spacing:2px;color:#8b949e;text-transform:uppercase}}
h1{{font:700 44px/1.2 Menlo,Consolas,monospace;color:#fff;margin:14px 0 10px;overflow-wrap:anywhere}}p{{font:22px Menlo,Consolas,monospace;color:#cc2a36;overflow-wrap:anywhere}}
em{{display:block;margin-top:48px;font-style:normal;color:#8b949e;font-size:14px}}</style>
<small>Front end</small><h1>{host}</h1><p>{path}</p><em>A stand-in page for this demo.</em>"""


def instance_hosts(ext):
    """The instances of every site in the built extension's table, in the order a new install uses them: { site key: [host, ...] }."""
    code = "const PP=require(process.argv[1]);process.stdout.write(JSON.stringify(Object.fromEntries(PP.SITES.map(s=>[s.key,s.instances]))))"
    out = subprocess.run(["node", "-e", code, os.path.join(ext, "js", "core.js")], check=True, capture_output=True, text=True)
    return {key: [u.replace("https://", "") for u in urls] for key, urls in json.loads(out.stdout).items()}


def wait_url(page, prefix, seconds=10):
    """Waits until the tab is at an address that starts with `prefix`. Playwright's own wait misses a tab that went through a page of the extension."""
    end = time.time() + seconds
    while time.time() < end:
        if page.url.startswith(prefix):
            return
        page.wait_for_timeout(100)   # not time.sleep: only this lets Playwright see the tab move
    raise TimeoutError("the tab did not reach %s, it is at %s" % (prefix, page.url))


def serve(mock, hosts):
    """The reading list, and a stand-in page for the first front end of each site on it."""
    mock.reset_behaviours()
    mock.behave("news.example", lambda path: (200, READING_LIST))
    for key in ("youtube.com", "reddit.com", "google.com"):
        mock.behave(hosts[key][0], lambda path, host=hosts[key][0]: (200, front_end(host, path)))


def slow(host, seconds=9):
    """A front end that takes `seconds` to answer."""
    def answer(path):
        time.sleep(seconds)
        return 200, front_end(host, path)
    return answer


def xdo(*args):
    subprocess.run(["xdotool", *args], check=True)


def glide(x0, y0, x1, y1, steps=24, delay=0.02):
    for i in range(1, steps + 1):
        t = i / steps
        t = t * t * (3 - 2 * t)
        xdo("mousemove", str(int(x0 + (x1 - x0) * t)), str(int(y0 + (y1 - y0) * t)))
        time.sleep(delay)


class Browser:
    def __init__(self, play, mock, ext, size, scale, kiosk=False):
        args = ["--disable-extensions-except=" + ext, "--load-extension=" + ext, f"--proxy-server=http://127.0.0.1:{mock.port}",
                "--proxy-bypass-list=<-loopback>", "--ignore-certificate-errors", "--no-first-run", "--no-default-browser-check",
                "--disable-features=DisableLoadExtensionCommandLineSwitch", "--window-position=0,0", "--window-size=%d,%d" % size,
                "--force-device-scale-factor=%d" % scale]
        if kiosk:
            args.append("--kiosk")
        kw = {"no_viewport": True} if kiosk else {"viewport": {"width": size[0], "height": size[1]}, "device_scale_factor": scale}
        self.ctx = play.chromium.launch_persistent_context(tempfile.mkdtemp(), channel="chromium", headless=False, args=args,
                                                           ignore_https_errors=True, ignore_default_args=["--disable-extensions"], **kw)
        sw = self.ctx.service_workers[0] if self.ctx.service_workers else self.ctx.wait_for_event("serviceworker", timeout=15000)
        self.origin = "chrome-extension://%s/" % sw.url.split("/")[2]
        # A new install opens the setup page in a tab of its own, in front: close it, so the recordings start on the tab they use.
        for _ in range(100):
            setup = [p for p in self.ctx.pages if "/html/welcome.html" in p.url]
            if setup:
                setup[0].close()
                break
            self.ctx.pages[0].wait_for_timeout(100)   # not time.sleep: only this lets Playwright see the new tab
        time.sleep(1)
        self.ctx.pages[0].bring_to_front()

    def close(self):
        self.ctx.close()


def stills(ext, out):
    from playwright.sync_api import sync_playwright
    out.mkdir(parents=True, exist_ok=True)
    mock = MockWeb()
    hosts = instance_hosts(ext)
    try:
        with sync_playwright() as play:
            b = Browser(play, mock, ext, (1280, 629), 2)
            try:
                page = b.ctx.new_page()
                page.set_viewport_size({"width": 1280, "height": 700})
                page.goto(b.origin + "html/selfcheck.html?tab=-1&url=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3Dabc123%26si%3Dtrack")
                page.wait_for_selector("#result:not([hidden])")
                page.screenshot(path=str(out / "check.png"))
                page.goto(b.origin + "html/options.html")
                page.wait_for_selector(".site-card")
                page.evaluate("document.querySelector('.site-card[data-site=\"youtube.com\"]').scrollIntoView({block: 'start'})")
                page.evaluate("window.scrollBy(0, -24)")
                page.screenshot(path=str(out / "options.png"))
                page.evaluate("document.querySelector('.site-card[data-site=\"genius.com\"]').scrollIntoView({block: 'start'})")
                page.evaluate("window.scrollBy(0, -24)")
                page.screenshot(path=str(out / "access.png"))
                page.evaluate("window.scrollTo(0, 0)")
                page.add_script_tag(url=b.origin + "js/migrate.js")
                page.evaluate("showUpdateNote({ removed: PPMigrate.defaultRemoved('chrome'), replaced: [], tracking: true })")
                page.evaluate("window.scrollBy(0, 150)")
                page.screenshot(path=str(out / "update.png"))
                pop = b.ctx.new_page()
                pop.set_viewport_size({"width": 340, "height": 640})
                pop.goto(b.origin + "html/popup.html")
                pop.wait_for_selector("#sites-list li")
                pop.screenshot(path=str(out / "popup.png"))
                setup = b.ctx.new_page()
                setup.set_viewport_size({"width": 1280, "height": 760})
                setup.goto(b.origin + "html/welcome.html")
                setup.wait_for_selector("#read-btn")
                setup.wait_for_selector("#read-state:not(:empty)")
                setup.screenshot(path=str(out / "setup.png"))
                # Two custom redirects, added through the background as Options does: adding one from the page asks the browser for access,
                # which a picture cannot answer. The list then shows them as a person who declined the prompt sees them.
                page.goto(b.origin + "html/options.html")
                for source in ("*.fandom.com", "tvtropes.org"):
                    page.evaluate("s => chrome.runtime.sendMessage({action: 'saveSettings', data: {rules: {add: [{source: s, target: 'https://wiki.example.net'}]}}})", source)
                page.reload()
                page.wait_for_selector(".site-card")
                page.evaluate("document.getElementById('rules-title').scrollIntoView({block: 'start'})")
                page.evaluate("window.scrollBy(0, -24)")
                page.screenshot(path=str(out / "custom.png"))
                # The page that waits for a front end: the first YouTube instance is slow, so after three seconds it offers the two buttons.
                mock.behave(hosts["youtube.com"][0], slow(hosts["youtube.com"][0]))
                wait = b.ctx.new_page()
                wait.set_viewport_size({"width": 1280, "height": 700})
                try:
                    wait.goto("https://www.youtube.com/watch?v=abc123&si=track", wait_until="commit")
                except Exception:
                    pass
                wait.wait_for_selector("body[data-state='slow']", timeout=20000)
                wait.screenshot(path=str(out / "failover.png"))
            finally:
                b.close()
    finally:
        mock.stop()


class Take:
    def __init__(self, b, path):
        self.b, self.path = b, str(path)
        self.page = b.ctx.pages[0]
        self.pointer = (W - 120, H - 90)
        xdo("mousemove", *map(str, self.pointer))

    def start(self):
        self.ff = subprocess.Popen(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-f", "x11grab", "-draw_mouse", "1", "-framerate", "15",
                                    "-video_size", "%dx%d" % (W, H), "-i", os.environ["DISPLAY"] + ".0", "-c:v", "libx264", "-preset", "ultrafast",
                                    "-crf", "14", "-pix_fmt", "yuv420p", self.path], stdin=subprocess.PIPE)
        time.sleep(1.0)

    def stop(self):
        self.ff.communicate(b"q")

    def move_to(self, selector):
        box = self.page.evaluate("s => { const r = document.querySelector(s).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }", selector)
        glide(*self.pointer, box[0], box[1])
        self.pointer = tuple(box)
        time.sleep(0.4)

    def click(self, selector):
        self.move_to(selector)
        xdo("click", "1")

    def home(self):
        glide(*self.pointer, W - 120, H - 90)
        self.pointer = (W - 120, H - 90)


def take_redirect(play, mock, ext, out, hosts):
    b = Browser(play, mock, ext, (W, H), 1, kiosk=True)
    try:
        t = Take(b, out / "redirect.mp4")
        t.page.goto("https://news.example/links")
        time.sleep(0.8)
        t.start()
        time.sleep(0.8)
        for link, host in (("#yt", hosts["youtube.com"][0]), ("#reddit", hosts["reddit.com"][0])):
            t.click(link)
            wait_url(t.page, "https://%s/" % host)
            time.sleep(2.2)
            t.page.go_back()
            time.sleep(0.5)
        t.home()
        time.sleep(0.6)
        t.stop()
    finally:
        b.close()


def take_check(play, mock, ext, out, hosts):
    b = Browser(play, mock, ext, (W, H), 1, kiosk=True)
    try:
        t = Take(b, out / "check.mp4")
        t.page.goto(b.origin + "html/selfcheck.html")
        time.sleep(0.8)
        t.start()
        time.sleep(0.8)
        t.click("#address")
        subprocess.run(["xdotool", "type", "--delay", "45", "https://www.reddit.com/r/privacy/?utm_source=share"], check=True)
        time.sleep(0.6)
        t.click("#go")
        t.page.wait_for_selector("#result:not([hidden])")
        time.sleep(3.0)
        t.home()
        t.page.goto(b.origin + "html/selfcheck.html")
        time.sleep(0.8)
        t.stop()
    finally:
        b.close()


def take_options(play, mock, ext, out, hosts):
    b = Browser(play, mock, ext, (W, H), 1, kiosk=True)
    try:
        t = Take(b, out / "options.mp4")
        t.page.goto(b.origin + "html/options.html")
        t.page.wait_for_selector(".site-card")
        t.page.evaluate("document.querySelector('.site-card[data-site=\"youtube.com\"]').scrollIntoView({block: 'start'})")
        t.page.evaluate("window.scrollBy(0, -24)")
        time.sleep(0.8)
        t.start()
        time.sleep(0.8)
        t.click(".site-card[data-site='youtube.com'] .instance-select")
        time.sleep(0.6)
        xdo("key", "Down")
        time.sleep(0.4)
        xdo("key", "Return")
        time.sleep(0.8)
        t.page.evaluate("document.getElementById('save-btn').scrollIntoView({block: 'nearest'})")
        t.page.evaluate("window.scrollTo(0, 0)")
        time.sleep(0.6)
        t.click("#save-btn")
        t.page.wait_for_selector("#message:text-is('Settings saved')")
        time.sleep(2.4)
        t.home()
        t.stop()
    finally:
        b.close()


def take_failover(play, mock, ext, out, hosts):
    first, second = hosts["youtube.com"][:2]
    mock.behave(first, slow(first))
    mock.behave(second, lambda path: (200, front_end(second, path)))
    b = Browser(play, mock, ext, (W, H), 1, kiosk=True)
    try:
        t = Take(b, out / "failover.mp4")
        t.page.goto("https://news.example/links")
        time.sleep(0.8)
        t.start()
        time.sleep(0.8)
        t.click("#yt")
        t.page.wait_for_selector("body[data-state='slow']", timeout=20000)
        time.sleep(1.4)
        t.click("#another")
        wait_url(t.page, "https://%s/" % second)
        time.sleep(2.2)
        t.home()
        time.sleep(0.6)
        t.stop()
    finally:
        b.close()


def takes(ext, out):
    from playwright.sync_api import sync_playwright
    out.mkdir(parents=True, exist_ok=True)
    mock = MockWeb()
    hosts = instance_hosts(ext)
    serve(mock, hosts)
    try:
        with sync_playwright() as play:
            for take in (take_redirect, take_check, take_options, take_failover):
                serve(mock, hosts)
                take(play, mock, ext, out, hosts)
    finally:
        mock.stop()


if __name__ == "__main__":
    if len(sys.argv) != 4 or sys.argv[1] not in ("stills", "takes") or not os.environ.get("DISPLAY"):
        sys.exit(__doc__)
    {"stills": stills, "takes": takes}[sys.argv[1]](str(Path(sys.argv[2]).resolve()), Path(sys.argv[3]).resolve())
