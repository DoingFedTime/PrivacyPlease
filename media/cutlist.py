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
# ---- act 2: a YouTube, an X and a Reddit link in turn, each on its front end (18 beats)
shot("2a", "redirect", "yt_aim", -0.15, 6)
shot("2b", "redirect", "x_aim", -0.15, 6)
shot("2c", "redirect", "reddit_aim", -0.15, 6)
# ---- act 3: a link full of tracking tags lands without them (12 beats)
shot("3", "strip", "click_aim", -0.3, 12)
# ---- act 4: a search goes to SearXNG, a map stays on Google, the popup brings the original back (16 beats)
shot("4a", "search", "search_click", -0.6, 3)
shot("4b", "search", "maps_click", -0.6, 4)
shot("4c", "search", "popup_open", -1.55, 9)
# ---- act 5: another YouTube instance chosen and saved, a switch in the popup, Check this page (16 beats)
shot("5a", "options", "select_open", -1.0, 5, crop=window(0.2, 0.28, 0.6))
shot("5b", "options", "save_click", -0.9, 4, crop=window(0.2, 0.1, 0.6))
shot("5c1", "check", "switch_click", -0.7, 2, speed=2.2)      # the switch, then the Check this page button, sped up
shot("5c2", "check", "typed", -1.7, 2, speed=2.0, crop=window(0.15, 0.1, 0.7))
shot("5c3", "check", "go_click", -0.5, 3, crop=window(0.15, 0.1, 0.7))
# ---- act 6: the first front end does not answer, the second is slow, the tab opens on it; then every front end is down and the original opens (24 beats)
shot("6a0", "failover", "click", -1.0, 2)
shot("6a1", "failover", "click", 0.2, 10, crop=window(0.12, 0.22, 0.62))   # the page that opens a front end, close up, until the tab leaves it
shot("6a2", "failover", "landed", -0.1, 4)
shot("6c1", "alldown", "click", -0.9, 5)
shot("6c2", "alldown", "landed", -0.1, 3)
# ---- act 6b: a custom redirect added in Options, the browser asks for that one site, the link redirects (16 beats)
shot("6b1", "custom", "typed", -0.8, 8, speed=1.6)
shot("6b2", "custom", "back", -0.3, 8)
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
    the extension's own address is the extension's: since 1.2.0 it asks a front end before opening it, so these exist, and each one must go to a
    stand-in host of the package's table (a front end or a custom redirect target), never anywhere else. Everything else is the browser (its
    spelling dictionary) or a page of the stand-in web, and is listed by kind; anything else is reported as unexplained and stops the build."""
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import film_lib as L
    out = {"by_take": {}, "browser": {}, "unexplained": [], "navigations": [], "outside": [], "total": 0}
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
                if host not in site_hosts:
                    out["outside"].append((take, url))
                if r[3] == "main frame":   # the page that opens a front end, or "Open the original": a navigation of the tab by the extension's page
                    out["navigations"].append((take, host))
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
    first = lambda key: facts["redirect"]["table"][key]
    # the claims of the cards, from the takes' own facts and the built package (every server name on screen is the first instance of its site in the package's own table)
    yt, x, rd, gg = (facts["redirect"]["table"][k][0] for k in ("youtube.com", "x.com", "reddit.com", "google.com"))
    assert facts["redirect"]["landed"] == {"yt": "https://%s/watch?v=abc123" % yt, "x": "https://%s/northwind/status/1234567890" % x,
                                           "reddit": "https://%s/r/privacy/comments/1abc23/best_tools/" % rd}, facts["redirect"]["landed"]
    assert facts["strip"]["landed"] == "https://%s/r/privacy/comments/1abc23/best_tools/" % rd, facts["strip"]["landed"]
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import film_lib as L
    tracked = [e for e in facts["strip"]["site_log"] if e[1] == rd and e[2] != "/favicon.ico" and e[0] > 0]
    assert tracked and all("?" not in e[2] for e in tracked), tracked     # the front end was asked for the address without its tags
    for tag in ("utm_source", "utm_medium", "utm_campaign", "fbclid", "utm_term"):
        assert tag in L.TRACKED, tag                                          # the link on the newsletter page really carries them
    assert facts["search"]["maps"] == "https://www.google.com/maps/place/Berlin"
    assert facts["search"]["search"] == "https://%s/search?q=privacy+tools" % gg
    assert facts["search"]["original"].startswith("https://www.google.com/search?q=privacy") and len(facts["search"]["tabs"]) == 1
    assert facts["options"]["message"] == "Settings saved" and facts["options"]["instance_before"] != facts["options"]["instance_chosen"]
    assert facts["options"]["instance_before"] == "https://" + yt
    assert facts["check"]["verdict"].startswith("This address is redirected to https://%s/" % yt) and "Removed from the address: si" in facts["check"]["rows"]
    assert facts["check"]["twitter_enabled_after"] is False
    # failover: the first YouTube front end was refused, the second answered slowly, and the page said both before the tab moved on
    yt2 = facts["redirect"]["table"]["youtube.com"][1]
    fo = facts["failover"]["yt_go"]
    assert [st[0] for st in fo] == ["failover", "slow", "done"], fo
    assert fo[0][2] == "%s did not answer. Trying %s." % (yt, yt2), fo[0]
    assert fo[1][2].startswith("%s is slow to answer" % yt2) and fo[1][3] is True, fo[1]
    assert facts["failover"]["landed"] == "https://%s/watch?v=abc123" % yt2
    # every front end of X down: the page says no private front end worked, and the original address opens
    ad = facts["alldown"]["x_go"]
    assert [st[0] for st in ad] == ["original"] and ad[0][1] == "No private front end worked" and ad[0][2] == "Opening x.com.", ad
    assert facts["alldown"]["landed"] == "https://x.com/northwind/status/1234567890" and len(facts["alldown"]["tabs"]) == 1
    # a custom redirect, added with the browser's own question about that one site, and then followed
    assert facts["custom"]["message"] == "Added fandom.example. Its links now go to https://breezewiki.example.", facts["custom"]["message"]
    assert facts["custom"]["landed"] == "https://breezewiki.example/wiki/Game_guide"
    req = requests_of(raw_dir, set(pkg_hosts))
    assert not req["unexplained"], "requests nobody can account for: " + str(req["unexplained"][:5])
    assert not req["outside"], "the extension asked a server that is not in its own table: " + str(req["outside"][:5])
    assert man["version"] == "1.2.0" and "storage" in man["permissions"]
    ev_cards = [
        bottom("0a", 0.1, 5.8, [["Same links.", False]]),
        bottom("0c", 0.0, 4.0, [["NO TRACKING", R], [".", False]]),
        {"kind": "slam", "t0": at("1"), "t1": at("1", 8), "dim": 1.0, "word": [["Privacy ", False], ["Please", R]], "size": 104, "uw": 820,
         "line": "Big sites, opened on private front ends."},
        bottom("2a", 2.4, 15.0, [["YouTube, X, Reddit. ", False], ["REDIRECTED", R], [".", False]]),
        bottom("3", 3.6, 8.2, [["Tracking tags ", False], ["STRIPPED", R], [".", False]]),
        bottom("4a", 0.2, 6.0, [["Only what you ", False], ["WANT", R], [".", False]]),
        bottom("5a", 0.2, 7.6, [["Your instance. Your ", False], ["RULES", R], [".", False]]),
        bottom("6a1", 0.8, 5.0, [["Dead server? ", False], ["SKIPPED", R], [".", False]]),
        bottom("6c1", 0.3, 7.4, [["Never a dead page", False], [".", R]]),
        bottom("6b2", 3.4, 4.5, [["Add your ", False], ["OWN", R], [".", False]]),
        {"kind": "end", "t0": at("7"), "t1": at("7", 12), "dim": 1.0, "title": "Privacy Please",
         "facts": [[["Free. Open source.", False]], [["Firefox and Chrome", False]]], "foot": "Shown on stand-in pages."},
    ]
    # a red outline round the address bar at the moment a link lands on its front end
    boxes = []
    for take, name, label in [("redirect", "yt_landed", "2a"), ("redirect", "x_landed", "2b"), ("redirect", "reddit_landed", "2c"), ("strip", "landed", "3"),
                              ("search", "search_landed", "4a"), ("search", "maps_landed", "4b"), ("failover", "landed", "6a2"), ("alldown", "landed", "6c2"),
                              ("custom", "landed", "6b2")]:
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
    for take, name in [("redirect", "yt_click"), ("redirect", "x_click"), ("redirect", "reddit_click"), ("strip", "click"), ("search", "search_click"),
                       ("search", "maps_click"), ("search", "original_click"), ("options", "select_open"), ("options", "save_click"), ("check", "switch_click"),
                       ("check", "go_click"), ("failover", "click"), ("alldown", "click"), ("custom", "add_click"), ("custom", "allow_click"), ("custom", "wiki_click")]:
        t = vt(take, name, 0.0, 0.0)
        if t is not None:
            ev.append({"t": t, "kind": "tick", "gain": 1.0})
    for take, name in [("options", "saved"), ("custom", "added")]:
        t = vt(take, name, 0.05, 0.0)
        if t is not None:
            ev.append({"t": t, "kind": "ok", "gain": 0.8})
    nums = {"extension_requests_by_take": req["by_take"], "browser_requests_by_kind": req["browser"], "requests_in_all_logs": req["total"],
            "tab_navigations_by_the_extension_pages": req["navigations"], "total_beats": TOTAL_BEATS, "permissions": man["permissions"],
            "front_ends_on_screen": {"youtube": [yt, yt2], "x": x, "reddit": rd, "search": gg, "custom": "breezewiki.example"}}
    global POSTER_AT
    POSTER_AT = at("2b", 4.0)
    return cards, ev, nums


def gain_ranges(ctx):
    return []
