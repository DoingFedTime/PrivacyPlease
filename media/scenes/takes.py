"""Films the takes of the Privacy Please hype video from the built Chrome package, unmodified: a real browser (Brave Origin) on a private X display,
a stand-in web (a reading list, a newsletter page, a plain page for every original site and every front end), real mouse moves, clicks and key
presses (xdotool), and the browser's own interface (address bar, toolbar button and popup, DevTools) around the page. Each take is one file in the
output folder with a JSON of the times of its beats, and runs in a browser of its own with a new profile.

  redirect   the reading list: a YouTube, an X and a Reddit link are clicked in turn and each lands on its front end
  strip      a newsletter page with a link full of tracking parameters: it lands on the front end with them gone
  search     a Google search link goes to SearXNG, a Google Maps link stays on Google, the popup's "Open the original" brings the search tab back
  options    the popup opens Options; another YouTube instance is chosen and saved
  check      the popup's switches and "Check this page" on a redirected tab
  devtools   the Network tab of the extension's own worker beside the browser, while links are clicked and redirected

Run it through media/film.sh, which puts the browser in a network namespace that has a loopback and nothing else:

    media/film.sh python3 media/scenes/takes.py UNPACKED_PACKAGE_DIR OUT_DIR [take names, default all]

The devtools take runs at device scale 2 (FILM_DPR=2), so the browser's narrowest window leaves room for DevTools beside it."""
import json
import os
import subprocess
import sys
import threading

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, ".."))
import film_lib as L  # noqa: E402
from film_lib import Rec, sleep  # noqa: E402
from session import Session  # noqa: E402

EXT_DIR, OUT = [os.path.abspath(a) for a in sys.argv[1:3]] if len(sys.argv) > 2 else ("", "")
WANT = sys.argv[3:]
TAKES = {}
K = L.DPR / 3.0                    # the screen positions below were measured at device scale 3
INFOBAR_CLOSE = (L.W - round(102 * K), round(327 * K))   # the browser's "installed theme" notice close button
ICON = (L.W - round(253 * K), round(179 * K))            # the extension's button in the toolbar (pinned)
POPUP_PROBE = (3100, 900)          # a point inside the popup, to learn where it is
HOME = (3300, 1850)                # where the pointer rests between actions


def take(fn):
    TAKES[fn.__name__.removeprefix("t_")] = fn
    return fn


class Ctx:
    def __init__(self, S, rec, pg):
        self.S, self.rec, self.pg, self.h = S, rec, pg, S.hand

    def mark(self, name, rect=None):
        return self.rec.mark(name, rect)

    def landed(self, part, timeout=15):
        """The tab's address once it holds `part` (the redirect has happened)."""
        for _ in range(int(timeout / 0.1)):
            for t in self.S.pages():
                if part in t["url"]:
                    return t["url"]
            sleep(0.1)
        raise RuntimeError("no tab with " + part + ": " + str([t["url"] for t in self.S.pages()]))

    def popup(self):
        """Click the toolbar button; the popup is a page of its own, calibrated so its buttons can be clicked."""
        self.h.click_at(*ICON, dur=0.5, pause=1.0)
        pop = self.S.page_target("popup.html")
        self.h.calibrate("popup", pop, POPUP_PROBE)
        return pop


def settle(S):
    """The page is open, the browser's notice put away, the real pointer calibrated against the page."""
    sleep(1.5)
    S.hand.click_at(*INFOBAR_CLOSE, dur=0.3, pause=0.8)
    pg = S.page_target(S.first.split("/")[2])
    S.hand.calibrate("page", pg, (1920, 1300))
    S.hand.move(*HOME, 0.3)
    return pg


def start(S, name, pg=None):
    pg = pg or settle(S)
    rec = Rec(S.xv, os.path.join(OUT, name + ".mp4"))
    return Ctx(S, rec, pg)


@take
def t_redirect(S):
    c = start(S, "redirect")
    c.mark("start")
    sleep(0.8)
    S.facts["landed"] = {}
    for key, link, part in (("yt", "#yt", "yewtu.be"), ("x", "#x", "nitter."), ("reddit", "#reddit", "redlib.")):
        c.mark(key + "_aim")
        rect = c.h.click("page", c.pg, link, dur=0.6, pause=0.0)
        c.mark(key + "_click", rect)
        S.facts["landed"][key] = c.landed(part)
        c.mark(key + "_landed")
        sleep(2.0)
        c.mark(key + "_hold")
        if key != "reddit":
            c.h.key("alt+Left", 1.0)
            c.mark(key + "_back")
    sleep(0.6)
    c.mark("end")
    c.rec.stop()


@take
def t_strip(S):
    c = start(S, "strip")
    c.mark("start")
    sleep(1.6)
    c.mark("click_aim")
    rect = c.h.click("page", c.pg, "#tracked", dur=0.7, pause=0.0)
    c.mark("click", rect)
    S.facts["landed"] = c.landed("redlib.")
    c.mark("landed")
    sleep(4.0)
    c.mark("hold")
    sleep(0.4)
    c.mark("end")
    c.rec.stop()


@take
def t_search(S):
    c = start(S, "search")
    c.mark("start")
    sleep(0.6)
    rect = c.h.click("page", c.pg, "#maps", dur=0.6, pause=0.0)
    c.mark("maps_click", rect)
    S.facts["maps"] = c.landed("www.google.com/maps")
    c.mark("maps_landed")
    sleep(1.6)
    c.mark("maps_hold")
    c.h.key("alt+Left", 1.0)
    c.mark("maps_back")
    rect = c.h.click("page", c.pg, "#search", dur=0.6, pause=0.0)
    c.mark("search_click", rect)
    S.facts["search"] = c.landed("searx.be")
    c.mark("search_landed")
    sleep(1.6)
    c.mark("search_hold")
    pop = c.popup()
    c.mark("popup_open")
    sleep(0.7)
    c.mark("popup_read")
    rect = c.h.click("popup", pop, "#open-original", dur=0.6, pause=0.0)
    c.mark("original_click", rect)
    S.facts["original"] = c.landed("www.google.com/search")
    c.mark("original_landed")
    sleep(2.2)
    c.mark("original_hold")
    S.facts["tabs"] = [t["url"] for t in S.pages()]
    c.rec.stop()


@take
def t_options(S):
    c = start(S, "options")
    c.mark("start")
    sleep(0.5)
    pop = c.popup()
    c.mark("popup_open")
    sleep(0.8)
    rect = c.h.click("popup", pop, "#options-btn", dur=0.6, pause=0.0)
    c.mark("options_click", rect)
    opt = S.page_target("options.html")
    S.facts["options_url"] = opt.info["url"]
    sleep(1.2)
    c.h.calibrate("options", opt, (1920, 1300))
    c.mark("options_open")
    sleep(0.6)
    sel = 'select[id="instance-youtube.com"]'
    for _ in range(40):    # the wheel, a real scroll down until the YouTube card is in the middle of the page
        c.h.xd("click", 5)
        sleep(0.18)
        top = opt.js("document.querySelector('%s').getBoundingClientRect().top" % sel)
        if top < 360:
            break
    sleep(0.9)
    c.mark("scrolled")
    S.facts["instance_before"] = opt.js("document.querySelector('%s').value" % sel)
    rect = c.h.click("options", opt, sel, dur=0.6, pause=0.7)
    c.mark("select_open", rect)
    c.h.key("Down", 0.4)
    c.h.key("Return", 0.7)
    S.facts["instance_chosen"] = opt.js("document.querySelector('%s').value" % sel)
    c.mark("instance_chosen")
    sleep(0.5)
    c.h.xd("key", "--clearmodifiers", "ctrl+Home")
    sleep(0.8)
    rect = c.h.click("options", opt, "#save-btn", dur=0.6, pause=0.0)
    c.mark("save_click", rect)
    for _ in range(60):
        if opt.js("document.getElementById('message').textContent") == "Settings saved":
            break
        sleep(0.1)
    S.facts["message"] = opt.js("document.getElementById('message').textContent")
    c.mark("saved")
    sleep(2.0)
    c.mark("end")
    c.rec.stop()


@take
def t_check(S):
    c = start(S, "check")
    c.mark("start")
    sleep(0.5)
    rect = c.h.click("page", c.pg, "#yt", dur=0.6, pause=0.0)
    c.mark("yt_click", rect)
    S.facts["landed"] = c.landed("yewtu.be")
    c.mark("yt_landed")
    sleep(1.0)
    pop = c.popup()
    c.mark("popup_open")
    sleep(1.2)
    sw = "js:document.querySelector('input[data-site=\"music.youtube.com\"]').parentElement"
    rect = c.h.click("popup", pop, sw, dur=0.6, pause=0.0)
    c.mark("switch_click", rect)
    sleep(0.5)
    S.facts["music_enabled_after"] = pop.js("document.querySelector('input[data-site=\"music.youtube.com\"]').checked")
    c.mark("switch_done")
    sleep(0.9)
    rect = c.h.click("popup", pop, "#selfcheck-btn", dur=0.7, pause=0.0)
    c.mark("check_click", rect)
    chk = S.page_target("selfcheck.html")
    c.h.calibrate("check", chk, (1920, 1300))
    for _ in range(80):
        if chk.js("!document.getElementById('result').hidden"):
            break
        sleep(0.1)
    c.mark("check_shown")
    sleep(1.0)
    rect = c.h.click("check", chk, "#address", dur=0.6, pause=0.2)
    c.h.key("ctrl+a", 0.2)
    c.h.type("https://www.youtube.com/watch?v=abc123&si=track", delay=40, pause=0.4)
    c.mark("typed")
    rect = c.h.click("check", chk, "#go", dur=0.5, pause=0.0)
    c.mark("go_click", rect)
    sleep(0.5)
    S.facts["verdict"] = chk.js("document.getElementById('verdict').textContent")
    S.facts["rows"] = chk.js("document.getElementById('rows').innerText")
    c.mark("explained")
    sleep(3.4)
    c.mark("end")
    c.rec.stop()


def lay_out(S, dt_id):
    """DevTools on the left, the browser (the page) on the right. The browser window is placed by the browser itself (a window manager's
    resize is undone when the browser re-lays its window out)."""
    browser_w = 865 * L.DPR       # the browser's narrowest window is 865 DIP wide; DevTools takes the rest of the screen
    dt_w = L.W - browser_w
    S.hand.xd("windowsize", dt_id, dt_w, L.H)
    S.hand.xd("windowmove", dt_id, 0, 0)
    subprocess.run(["wmctrl", "-i", "-r", hex(int(dt_id)), "-b", "add,above"], env=S.xv.env(), check=True)
    bc = L.BrowserCDP(S.port)
    tid = next(t["targetId"] for t in bc.send("Target.getTargets")["targetInfos"] if t["type"] == "page" and "news.example" in t["url"])
    win = bc.send("Browser.getWindowForTarget", {"targetId": tid})["windowId"]
    bc.send("Browser.setWindowBounds", {"windowId": win, "bounds": {"windowState": "normal"}})
    sleep(0.5)
    bc.send("Browser.setWindowBounds", {"windowId": win, "bounds": {"left": (L.W - browser_w) // L.DPR, "top": 0, "width": 865, "height": L.H // L.DPR}})
    S.facts["browser_window"] = bc.send("Browser.getWindowBounds", {"windowId": win})["bounds"]
    sleep(1.2)
    bc.close()


class WorkerNetwork(threading.Thread):
    """Counts the requests the extension's own worker starts, asked of the browser over its DevTools port (Network events of the worker
    target), independently of the DevTools window on the screen."""

    def __init__(self, port):
        super().__init__(daemon=True)
        self.port, self.count, self.urls, self.stop_flag = port, 0, [], False
        t = next(t for t in L.list_targets(port) if t["type"] == "service_worker")
        import websocket
        self.ws = websocket.create_connection(t["webSocketDebuggerUrl"], suppress_origin=True)
        self.ws.send(json.dumps({"id": 1, "method": "Network.enable"}))
        self.start()

    def run(self):
        self.ws.settimeout(0.5)
        while not self.stop_flag:
            try:
                m = json.loads(self.ws.recv())
            except Exception:
                continue
            if m.get("method") == "Network.requestWillBeSent":
                self.count += 1
                self.urls.append(m["params"]["request"]["url"])

    def finish(self):
        self.stop_flag = True
        sleep(0.7)
        try:
            self.ws.close()
        except Exception:
            pass


@take
def t_devtools(S):
    pg = settle(S)
    # (not filmed) the browser's own page of tools lists the extension's worker, and its inspect link opens DevTools for it in a window of its own
    pg.send("Page.navigate", {"url": "chrome://inspect/#service-workers"})
    sleep(2.0)
    ins = S.page_target("inspect")
    pos = None
    for _ in range(10):
        pos = L.find_text(S.xv, "inspect", region=(round(500 * K), round(400 * K), round(800 * K), round(250 * K)))
        if pos:
            break
        sleep(0.5)
    S.hand.click_at(pos[0], pos[1], dur=0.5, pause=3.0)
    wins = {w[5]: w[0] for w in L.windows(S.xv) if w[5]}
    dt = next(v for k, v in wins.items() if k == "DevTools")
    ins.send("Page.navigate", {"url": S.first})
    ins.close()
    lay_out(S, dt)
    net = WorkerNetwork(S.port)
    pg = S.page_target("news.example")
    S.hand.calibrate("page", pg, (L.W - 300, 900))
    S.hand.move(1500, 1900, 0.3)
    rec = Rec(S.xv, os.path.join(OUT, "devtools.mp4"))
    c = Ctx(S, rec, pg)
    c.mark("start")
    sleep(0.8)
    pos = L.find_text(S.xv, "Network", region=(0, 0, 1700, 120))
    c.h.click_at(pos[0], pos[1], dur=0.7, pause=1.2)
    c.mark("network_tab")
    sleep(1.2)
    S.facts["landed"] = {}
    for key, link, part in (("yt", "#yt", "yewtu.be"), ("x", "#x", "nitter."), ("reddit", "#reddit", "redlib.")):
        rect = c.h.click("page", pg, link, dur=0.7, pause=0.0)
        c.mark(key + "_click", rect)
        S.facts["landed"][key] = c.landed(part)
        c.mark(key + "_landed")
        sleep(1.5)
        c.mark(key + "_hold")
        if key != "reddit":
            c.h.key("alt+Left", 1.0)
            c.mark(key + "_back")
    sleep(0.8)
    c.mark("end")
    net.finish()
    S.facts["worker_requests"] = net.count
    S.facts["worker_request_urls"] = net.urls
    rec.stop()


def run(name):
    with Session(EXT_DIR, OUT, name, first="https://news.example/digest" if name == "strip" else "https://news.example/reading") as S:
        try:
            TAKES[name](S)
        except BaseException:
            try:
                json.dump(S.facts, open(os.path.join(OUT, name + "-facts-failed.json"), "w"), indent=1, default=str)
                S.shot("fail-" + name, 1920)
            except Exception:
                pass
            raise
        S.facts["site_log"] = S.site.log()
        with open(os.path.join(OUT, name + "-facts.json"), "w") as f:
            json.dump(S.facts, f, indent=1)
    print("take", name, "done", flush=True)


if __name__ == "__main__":
    if not EXT_DIR:
        sys.exit(__doc__)
    for n in (WANT or list(TAKES)):
        run(n)
