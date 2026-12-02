"""Films the takes of the Privacy Please hype video from the built Chrome package, unmodified: a real browser (Brave Origin) on a private X display,
a stand-in web (a reading list, a newsletter page, a plain page for every original site and every front end), real mouse moves, clicks and key
presses (xdotool), and the browser's own interface (address bar, toolbar button and popup, permission prompt) around the page. Each take is one
file in the output folder with a JSON of the times of its beats, and runs in a browser of its own with a new profile.

  redirect   the reading list: a YouTube, an X and a Reddit link are clicked in turn and each lands on its front end
  strip      a newsletter page with a link full of tracking parameters: it lands on the front end with them gone
  search     a Google search link goes to SearXNG, a Google Maps link stays on Google, the popup's "Open the original" brings the search tab back
  options    the popup opens Options; another YouTube instance is chosen and saved
  check      the popup's switches and "Check this page" on a redirected tab
  failover   the first YouTube front end does not answer and the second is slow: the page says so, and the tab opens on the second
  alldown    every X front end does not answer: the page says no private front end worked and opens the original
  custom     Options, Custom redirects: a site and a front end are typed in, the browser asks for that one site, and the link redirects

Run it through media/film.sh, which puts the browser in a network namespace that has a loopback and nothing else:

    media/film.sh python3 media/scenes/takes.py UNPACKED_PACKAGE_DIR OUT_DIR [take names, default all]"""
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, ".."))
import film_lib as L  # noqa: E402
from film_lib import Rec, Target, sleep  # noqa: E402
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

    def landed(self, part, timeout=20):
        """The tab's address once it holds `part` (the redirect has happened)."""
        for _ in range(int(timeout / 0.1)):
            for t in self.S.pages():
                if part in t["url"] and "go.html" not in t["url"]:
                    return t["url"]
            sleep(0.1)
        raise RuntimeError("no tab with " + part + ": " + str([t["url"] for t in self.S.pages()]))

    def popup(self):
        """Click the toolbar button; the popup is a page of its own, calibrated so its buttons can be clicked."""
        self.h.click_at(*ICON, dur=0.5, pause=1.0)
        pop = self.S.page_target("popup.html")
        self.h.calibrate("popup", pop, POPUP_PROBE)
        return pop

    def watch_go(self, until, label):
        """Follows the page that opens a front end (go.html) while it is on screen: marks every state it passes through (probing, slow,
        failover, original) and keeps what it said. Returns when the tab holds `until`."""
        said = []
        go = None
        for _ in range(200):
            go = next((t for t in self.S.pages() if "go.html" in t["url"]), None)
            if go or any(until in t["url"] and "go.html" not in t["url"] for t in self.S.pages()):
                break
            sleep(0.05)
        if go:
            tgt = Target(self.S.port, lambda t: t["type"] == "page" and "go.html" in t["url"])
            last = None
            while True:
                try:
                    st = tgt.js("[document.body.dataset.state, document.getElementById('headline').textContent, document.getElementById('detail').textContent, !document.getElementById('actions').hidden]")
                except Exception:
                    break
                if st != last:
                    last = st
                    said.append(st)
                    self.mark(label + "_go_" + st[0])
                if any(until in t["url"] and "go.html" not in t["url"] for t in self.S.pages()):
                    break
                sleep(0.04)
            tgt.close()
        self.S.facts[label + "_go"] = said
        return said


def settle(S):
    """The page is open, the setup tab closed, the browser's notice put away, the real pointer calibrated against the page."""
    S.close_welcome()
    sleep(1.0)
    S.hand.click_at(*INFOBAR_CLOSE, dur=0.3, pause=0.8)
    pg = S.page_target(S.first.split("/")[2])
    S.hand.calibrate("page", pg, (1920, 1300))
    S.hand.move(*HOME, 0.3)
    return pg


def start(S, name, pg=None):
    pg = pg or settle(S)
    rec = Rec(S.xv, os.path.join(OUT, name + ".mp4"))
    return Ctx(S, rec, pg)


def default_of(S, key):
    return S.instances[key][0]


@take
def t_redirect(S):
    c = start(S, "redirect")
    c.mark("start")
    sleep(0.8)
    S.facts["landed"] = {}
    for key, link, part in (("yt", "#yt", default_of(S, "youtube.com")), ("x", "#x", default_of(S, "x.com")), ("reddit", "#reddit", default_of(S, "reddit.com"))):
        c.mark(key + "_aim")
        rect = c.h.click("page", c.pg, link, dur=0.6, pause=0.0)
        c.mark(key + "_click", rect)
        S.facts["landed"][key] = c.landed("https://" + part + "/")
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
    S.facts["landed"] = c.landed("https://" + default_of(S, "reddit.com") + "/")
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
    S.facts["search"] = c.landed("https://" + default_of(S, "google.com") + "/")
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
    S.facts["landed"] = c.landed("https://" + default_of(S, "youtube.com") + "/")
    c.mark("yt_landed")
    sleep(1.0)
    pop = c.popup()
    c.mark("popup_open")
    sleep(1.2)
    sw = "js:document.querySelector('input[data-site=\"twitter.com\"]').parentElement"
    rect = c.h.click("popup", pop, sw, dur=0.6, pause=0.0)
    c.mark("switch_click", rect)
    sleep(0.5)
    S.facts["twitter_enabled_after"] = pop.js("document.querySelector('input[data-site=\"twitter.com\"]').checked")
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


# The failover takes. A front end that does not answer is a name the browser cannot connect to (the connection is refused, as for a server that is
# switched off). A slow one answers the extension's check after a few seconds; the page that opens it is a plain page load, which is answered at once.
@take
def t_failover(S):
    c = start(S, "failover")
    second = S.instances["youtube.com"][1]
    c.mark("start")
    sleep(0.8)
    c.mark("aim")
    rect = c.h.click("page", c.pg, "#yt", dur=0.6, pause=0.0)
    c.mark("click", rect)
    c.watch_go("https://" + second + "/watch", "yt")
    S.facts["landed"] = c.landed("https://" + second + "/watch")
    c.mark("landed")
    sleep(2.0)
    c.mark("hold")
    c.rec.stop()


@take
def t_alldown(S):
    c = start(S, "alldown")
    c.mark("start")
    sleep(0.8)
    c.mark("aim")
    rect = c.h.click("page", c.pg, "#x", dur=0.6, pause=0.0)
    c.mark("click", rect)
    c.watch_go("https://x.com/", "x")
    S.facts["landed"] = c.landed("https://x.com/")
    c.mark("landed")
    sleep(2.4)
    c.mark("hold")
    S.facts["tabs"] = [t["url"] for t in S.pages()]
    c.rec.stop()


@take
def t_custom(S):
    c = start(S, "custom")
    c.mark("start")
    sleep(0.5)
    pop = c.popup()
    c.mark("popup_open")
    sleep(0.6)
    rect = c.h.click("popup", pop, "#options-btn", dur=0.6, pause=0.0)
    c.mark("options_click", rect)
    opt = S.page_target("options.html")
    sleep(1.2)
    c.h.calibrate("options", opt, (1920, 1300))
    c.mark("options_open")
    sleep(0.4)
    for _ in range(40):    # the wheel, a real scroll down until the custom redirects are on the page
        c.h.xd("click", 5)
        sleep(0.18)
        if opt.js("document.getElementById('rule-add').getBoundingClientRect().bottom") < 640:
            break
    sleep(0.8)
    c.mark("scrolled")
    c.h.click("options", opt, "#rule-source", dur=0.6, pause=0.2)
    c.h.type("fandom.example", delay=60, pause=0.3)
    c.h.click("options", opt, "#rule-target", dur=0.5, pause=0.2)
    c.h.type("https://breezewiki.example", delay=60, pause=0.5)
    c.mark("typed")
    rect = c.h.click("options", opt, "#rule-add", dur=0.6, pause=0.0)
    c.mark("add_click", rect)
    sleep(1.2)
    c.mark("prompt")
    S.shot("custom-prompt", 1920)
    pos = None
    for _ in range(20):
        pos = L.find_text(S.xv, "Allow", region=(1000, 200, 1800, 800))     # the prompt hangs under the toolbar; the page below has the word too
        if pos:
            break
        sleep(0.4)
    if not pos:
        S.shot("custom-noprompt", 1920)
        raise RuntimeError("the browser's permission prompt was not found")
    c.h.click_at(pos[0], pos[1], dur=0.7, pause=0.0)
    c.mark("allow_click")
    for _ in range(80):
        if (opt.js("document.getElementById('message').textContent") or "").startswith("Added"):
            break
        sleep(0.1)
    S.facts["message"] = opt.js("document.getElementById('message').textContent")
    S.facts["rule_row"] = opt.js("document.getElementById('rules-list').innerText")
    c.mark("added")
    sleep(1.6)
    c.h.key("ctrl+w", 1.0)       # the options tab is closed, the reading list is in front again
    c.mark("back")
    rect = c.h.click("page", c.pg, "#wiki", dur=0.7, pause=0.0)
    c.mark("wiki_click", rect)
    c.watch_go("https://breezewiki.example/", "wiki")
    S.facts["landed"] = c.landed("https://breezewiki.example/")
    c.mark("landed")
    sleep(2.4)
    c.mark("end")
    c.rec.stop()


def run(name):
    kw = {}
    first = "https://news.example/digest" if name == "strip" else "https://news.example/reading"
    if name in ("failover", "alldown"):
        table = Session(EXT_DIR, OUT, name, first=first).instances      # reads the package's own table of front ends
        yt, x = table["youtube.com"], table["x.com"]
        kw = {"dead": [yt[0]], "slow": {yt[1]: 4.4}} if name == "failover" else {"dead": x}
    with Session(EXT_DIR, OUT, name, first=first, **kw) as S:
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
