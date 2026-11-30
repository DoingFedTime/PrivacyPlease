"""The cut of the Privacy Please hype video, on the beat grid of the music (148.07 beats a minute, so a beat is 0.405 s, 12.2 frames at 30 a second; a
shot starts on the frame nearest its beat). Music and picture share one clock: see music.json (which beats of the track play under which beats of the video).
SHOTS: take, source start (a mark of the take plus an offset in seconds), length in beats, crop (fractions of the take's frame), push-in.
A card is a plate of words over the footage; every one is on screen for words / 3 + 0.5 seconds at least (build_promo.py refuses a shorter one)."""
import os
import sys

FULL = (0.0, 0.0, 1.0, 1.0)
SHOTS = []


def shot(label, take, name, off, beats, crop=FULL, speed=1.0, push=0.0, focus=(0.5, 0.5), fade=None):
    SHOTS.append({"label": label, "take": take, "src": (take, name, off), "beats": beats, "crop": crop, "speed": speed, "push": push,
                  "focus": focus, "black": False, "fade": fade, "pad": False})


def black(label, beats):
    SHOTS.append({"label": label, "beats": beats, "black": True, "take": None, "src": 0.0})


def window(x0, y0, w):
    """A 16:9 crop of the take's frame: its left and top edge and its width, as fractions."""
    return (x0, y0, w, w)   # the height fraction is the width fraction: the frame is 16:9, so equal fractions are 16:9


# ---- act 0: three flashes (10 beats): a YouTube link becomes a front end, a Reddit link too, a link full of tracking tags lands clean
shot("0a", "redirect", "yt_click", -0.55, 3)
shot("0b", "redirect", "reddit_click", -0.55, 3)
shot("0c", "strip", "click", -0.8, 4)
# ---- act 1: the wordmark (8 beats)
black("1", 8)
# ---- act 2: a YouTube, an X and a Reddit link in turn, each on its front end (20 beats)
shot("2a", "redirect", "yt_aim", -0.15, 7)
shot("2b", "redirect", "x_aim", -0.15, 7)
shot("2c", "redirect", "reddit_aim", -0.15, 6)
# ---- act 3: a link full of tracking tags lands without them (12 beats)
shot("3", "strip", "click_aim", -0.3, 12)
# ---- act 4: a search goes to SearXNG, a map stays on Google, the popup brings the original back (16 beats)
shot("4a", "search", "search_click", -0.6, 3)
shot("4b", "search", "maps_click", -0.6, 4)
shot("4c", "search", "popup_open", -1.55, 9)
# ---- act 5: another YouTube instance chosen and saved, a switch in the popup, Check this page (20 beats)
shot("5a", "options", "select_open", -1.0, 5, crop=window(0.2, 0.28, 0.6))
shot("5b", "options", "save_click", -0.9, 3, crop=window(0.2, 0.0, 0.6))
shot("5c1", "check", "switch_click", -0.7, 4, speed=2.2)      # the switch, then the Check this page button, sped up
shot("5c2", "check", "typed", -1.2, 3, crop=window(0.15, 0.1, 0.7))
shot("5c3", "check", "go_click", -0.5, 5, crop=window(0.15, 0.1, 0.7))
# ---- act 6: the Network tab of the extension's own worker beside the browser, links redirected (14 beats)
shot("6a", "devtools", "network_tab", -2.1, 5)     # starts on the Console, whose context is the extension's background.js, then the Network tab
shot("6b", "devtools", "yt_click", -0.6, 5)
shot("6c", "devtools", "x_click", -0.6, 4)
# ---- act 7: the end card (12 beats)
black("7", 12)

BPM = 148.07
BEAT = 60.0 / BPM
START = {}
_t = 0
for _s in SHOTS:
    START[_s["label"]] = _t
    _t += _s["beats"]
TOTAL_BEATS = _t
SHOT_BEATS = {_s["label"]: _s["beats"] for _s in SHOTS}
FADE_OUT = 2.0
FADE_IN = 0.0
MUSIC_GAIN = 1.0
POSTER_AT = 0.0
ADDRESS_BAR = (224, 42, 832, 36)    # the address bar of the browser window at device scale 3, in the 1280x720 frame


def at(label, off=0.0):
    return (START[label] + off) * BEAT


R = True


def bottom(label, off, beats, parts, py=574, h=100, **kw):
    return {"kind": "word", "band": True, "t0": at(label, off), "t1": at(label, off + beats), "lines": [parts], "pos": "bottom", "py": py, "h": h,
            "px0": 0, "pw": 1280, "dim": 0.4, **kw}


def requests_of(raw_dir, site_hosts):
    """Every request the browsers started during the takes, from their own network logs, sorted by who started it. A request whose initiator is
    the extension's own address is the extension's. Everything else is the browser (its spelling dictionary) or a page of the stand-in web, and
    is listed by kind; anything else is reported as unexplained and stops the build."""
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import film_lib as L
    out = {"by_take": {}, "browser": {}, "unexplained": [], "navigations": [], "total": 0}
    for f in sorted(os.listdir(raw_dir)):
        if not f.endswith("-netlog.json"):
            continue
        take = f[: -len("-netlog.json")]
        ext = {}
        for r in L.net_requests(os.path.join(raw_dir, f)):
            url, init = r[1], r[2] or ""
            host = url.split("/")[2] if "//" in url else url[:40]
            path = url.split("/", 3)[3] if url.count("/") >= 3 else ""
            out["total"] += 1
            if init.startswith("chrome-extension://") and url.startswith(("http:", "https:", "ws:", "wss:", "ftp:")):
                if r[3] == "main frame":   # the tab the user pressed "Open the original" on, sent back to its address: a navigation of the tab, not a fetch of the extension
                    out["navigations"].append((take, url))
                else:
                    ext[host] = ext.get(host, 0) + 1
            elif host == "dict.brave.com" and path.startswith("edgedl/chrome/dict/"):
                out["browser"]["browser dictionary"] = out["browser"].get("browser dictionary", 0) + 1
            elif host in site_hosts:
                out["browser"]["stand-in site"] = out["browser"].get("stand-in site", 0) + 1
            elif url.startswith(("chrome-extension://", "devtools://", "chrome://", "brave://")):
                out["browser"]["browser's own pages"] = out["browser"].get("browser's own pages", 0) + 1
            else:
                out["unexplained"].append((take, url, init, r[3]))
        out["by_take"][take] = ext
    return out


def cards_and_events(ctx):
    vt, facts, pkg_hosts = ctx["vt"], ctx["facts"], ctx["hosts"]
    man = ctx["manifest"]
    raw_dir = os.environ["RAW_DIR"]
    # the claims of the cards, from the takes' own facts and the built package
    assert facts["redirect"]["landed"] == {"yt": "https://yewtu.be/watch?v=abc123", "x": "https://nitter.tiekoetter.is/northwind/status/1234567890",
                                           "reddit": "https://redlib.thepixora.com/r/privacy/comments/1abc23/best_tools/"}, facts["redirect"]["landed"]
    assert facts["devtools"]["landed"] == facts["redirect"]["landed"]
    assert facts["strip"]["landed"] == "https://redlib.thepixora.com/r/privacy/comments/1abc23/best_tools/", facts["strip"]["landed"]
    tracked = [e for e in facts["strip"]["site_log"] if e[1].startswith("redlib.") and e[2] != "/favicon.ico"]
    assert tracked and all("?" not in e[2] for e in tracked), tracked     # the front end was asked for the address without its tags
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import film_lib as L
    for tag in ("utm_source", "utm_medium", "utm_campaign", "fbclid", "utm_term"):
        assert tag in L.TRACKED, tag                                          # the link on the newsletter page really carries them
    assert facts["search"]["maps"] == "https://www.google.com/maps/place/Berlin"
    assert facts["search"]["search"] == "https://searx.be/search?q=privacy+tools"
    assert facts["search"]["original"].startswith("https://www.google.com/search?q=privacy") and len(facts["search"]["tabs"]) == 1
    assert facts["options"]["message"] == "Settings saved" and facts["options"]["instance_before"] != facts["options"]["instance_chosen"]
    assert facts["check"]["verdict"].startswith("This address is redirected to https://yewtu.be/") and "Removed from the address: si" in facts["check"]["rows"]
    assert facts["check"]["music_enabled_after"] is False
    assert facts["devtools"]["worker_requests"] == 0 and not facts["devtools"]["worker_request_urls"], facts["devtools"]["worker_request_urls"]
    req = requests_of(raw_dir, set(pkg_hosts))
    assert not req["unexplained"], "requests nobody can account for: " + str(req["unexplained"][:5])
    assert all(not v for v in req["by_take"].values()), "the extension started a request: " + str(req["by_take"])
    assert [t for t, _ in req["navigations"]] == ["search"], req["navigations"]     # only "Open the original" sends a tab anywhere, and only when pressed
    assert man["version"] and "storage" in man["permissions"]
    ev_cards = [
        bottom("0a", 0.1, 5.8, [["Same links.", False]]),
        bottom("0c", 0.0, 4.0, [["NO TRACKING", R], [".", False]]),
        {"kind": "slam", "t0": at("1"), "t1": at("1", 8), "dim": 1.0, "word": [["Privacy ", False], ["Please", R]], "size": 104, "uw": 820,
         "line": "Big sites, opened on private front ends."},
        bottom("2a", 2.4, 17.0, [["YouTube, X, Reddit. ", False], ["REDIRECTED", R], [".", False]]),
        bottom("3", 3.6, 8.2, [["Tracking tags ", False], ["STRIPPED", R], [".", False]]),
        bottom("4a", 0.2, 6.0, [["Only what you ", False], ["WANT", R], [".", False]]),
        bottom("5a", 0.2, 7.6, [["Your instance. Your ", False], ["RULES", R], [".", False]]),
        {"kind": "word", "band": True, "t0": at("6a", 3.4), "t1": at("6c", 3.9), "lines": [[["ZERO", R], [" requests of its own.", False]], [["No telemetry.", False]]],
         "big2": True, "pos": "bottom", "py": 480, "h": 150, "px0": 0, "pw": 1280, "dim": 0.4},
        {"kind": "end", "t0": at("7"), "t1": at("7", 12), "dim": 1.0, "title": "Privacy Please",
         "facts": [[["Free. Open source.", False]], [["Firefox and Chrome", False]]], "foot": "Shown on stand-in pages."},
    ]
    # a red outline round the address bar at the moment a link lands on its front end
    boxes = []
    for take, name, label in [("redirect", "yt_landed", "2a"), ("redirect", "x_landed", "2b"), ("redirect", "reddit_landed", "2c"), ("strip", "landed", "3"),
                              ("search", "search_landed", "4a"), ("search", "maps_landed", "4b")]:
        t = vt(take, name, 0.0, 0.0, label)
        if t is not None:
            end = min(t + 1.5, at(label, SHOT_BEATS[label]) - 0.05)    # never into the next shot
            boxes.append({"kind": "box", "t0": t + 0.05, "t1": end, "x": ADDRESS_BAR[0], "y": ADDRESS_BAR[1], "w": ADDRESS_BAR[2], "h": ADDRESS_BAR[3]})
    cards = ev_cards + boxes
    ev = [{"t": 0.25, "kind": "rise", "dur": 2.7, "gain": 2.2}, {"t": at("1"), "kind": "boom", "gain": 1.0}, {"t": at("7"), "kind": "boom", "gain": 1.0}]
    for k in ev_cards:
        if k["kind"] == "word" and k["t0"] > at("1"):
            ev.append({"t": k["t0"], "kind": "whoosh", "dur": 0.35, "gain": 0.5})
    # the sound of the clicks, laid on the moments they happen in the footage
    for take, name, kind, g in [("redirect", "yt_click", "tick", 1.0), ("redirect", "x_click", "tick", 1.0), ("redirect", "reddit_click", "tick", 1.0),
                                ("strip", "click", "tick", 1.0), ("search", "search_click", "tick", 1.0), ("search", "maps_click", "tick", 1.0),
                                ("search", "original_click", "tick", 1.0), ("options", "select_open", "tick", 1.0), ("options", "save_click", "tick", 1.0),
                                ("check", "switch_click", "tick", 1.0), ("check", "go_click", "tick", 1.0), ("devtools", "network_tab", "tick", 1.0),
                                ("devtools", "yt_click", "tick", 1.0), ("devtools", "x_click", "tick", 1.0)]:
        t = vt(take, name, 0.0, 0.0)
        if t is not None:
            ev.append({"t": t, "kind": kind, "gain": g})
    t = vt("options", "saved", 0.05, 0.0)
    if t is not None:
        ev.append({"t": t, "kind": "ok", "gain": 0.8})
    nums = {"extension_requests_by_take": req["by_take"], "browser_requests_by_kind": req["browser"], "requests_in_all_logs": req["total"],
            "worker_requests_seen_by_the_browser": facts["devtools"]["worker_requests"], "tab_navigations_by_the_extension": req["navigations"], "total_beats": TOTAL_BEATS, "permissions": man["permissions"]}
    global POSTER_AT
    POSTER_AT = at("6b", 3.0)
    return cards, ev, nums


def gain_ranges(ctx):
    return []
