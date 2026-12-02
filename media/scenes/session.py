"""One filming session: a new browser profile (Brave Origin) with the built Privacy Please package loaded and pinned to the toolbar, the stand-in web
served under every host name the extension acts on, and the real input devices (xdotool). Used by takes.py; each take starts its own session, so a
take can be filmed again alone.

The session is meant to run inside `unshare -rn` (media/film.sh): the browser then has a loopback and nothing else, so a start page, a
dictionary download or an update check cannot leave the machine, whatever the browser's own settings say."""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, ".."))
import film_lib as L  # noqa: E402
from film_lib import Hand, Target, WebSite, Xvfb, sleep  # noqa: E402

SCRATCH = os.environ.get("TMPDIR") or tempfile.gettempdir()
THEME_DIR = os.path.join(HERE, "..", "frame-theme")
FIRST = "https://" + L.READING_HOST + "/reading"


def hosts_of(pkg_dir):
    """Every host name the package can send a tab to or act on, read from its manifest, plus the stand-in site's own and the original sites."""
    man = json.load(open(os.path.join(pkg_dir, "manifest.json")))
    out = set(L.ORIGINALS) | {L.READING_HOST} | set(L.FRONT_ENDS)
    for pat in man.get("host_permissions", []) + man.get("optional_host_permissions", []):
        host = pat.split("://", 1)[1].split("/", 1)[0]
        if "*" not in host:
            out.add(host)
    return sorted(out)


def front_ends_of(pkg_dir):
    """The front end servers of the built package's own table (js/core.js), each with the software the stand-in page names, and the
    instances of every site in the order a new install uses them: ({ host: software }, { site key: [host, ...] })."""
    code = "const PP=require(process.argv[1]);process.stdout.write(JSON.stringify(Object.fromEntries(PP.SITES.map(s=>[s.key,s.instances]))))"
    sites = json.loads(subprocess.run(["node", "-e", code, os.path.join(pkg_dir, "js", "core.js")], check=True, capture_output=True, text=True).stdout)
    inst = {k: [u.replace("https://", "") for u in v] for k, v in sites.items()}
    kinds = {h: L.KINDS[k] for k, hosts in inst.items() if k in L.KINDS for h in hosts}
    return kinds, inst


class Session:
    """`dead`: front end hosts that do not answer (connection refused). `slow`: { host: seconds } a front end takes to answer the extension's check."""

    def __init__(self, pkg_dir, out_dir, name, first=FIRST, prefs=None, extra=None, dead=(), slow=None):
        self.pkg_dir, self.out, self.name, self.first, self.prefs, self.extra = pkg_dir, out_dir, name, first, dict(prefs or {}), list(extra or [])
        self.dead, self.slow = list(dead), dict(slow or {})
        kinds, self.instances = front_ends_of(pkg_dir)
        L.FRONT_ENDS.update(kinds)
        self.facts = {}
        os.makedirs(out_dir, exist_ok=True)

    def start(self):
        self.root = tempfile.mkdtemp(prefix="site-", dir=SCRATCH)
        self.theme = os.path.join(self.root, "frame-theme")
        shutil.copytree(THEME_DIR, self.theme)
        self.load_dir = os.path.join(self.root, "loaded")      # the browser writes its own _metadata folder into the folder it loads
        shutil.copytree(self.pkg_dir, self.load_dir)
        self.site = WebSite(hosts_of(self.pkg_dir), dead=self.dead, slow=self.slow)
        self.xv = Xvfb()
        self.hand = Hand(self.xv)
        self.profile = tempfile.mkdtemp(prefix="prof-", dir=SCRATCH)
        self.home = tempfile.mkdtemp(prefix="home-", dir=SCRATCH)
        self.downloads = os.path.join(self.home, "Downloads")
        os.makedirs(self.downloads)
        self.netlog = os.path.join(self.out, f"{self.name}-netlog.json")
        self.ext_id = L.unpacked_extension_id(self.load_dir)
        prefs = {"extensions": {"pinned_extensions": [self.ext_id]}}
        prefs.update(self.prefs)
        self.proc, self.port = L.launch(self.xv, self.load_dir + "," + self.theme, self.site, self.profile, netlog=self.netlog, download_dir=self.downloads,
                                        prefs_extra=prefs, extra=["--force-dark-mode"] + self.extra, start_url=self.first)
        self.facts["extension_id"] = self.ext_id
        self.facts["table"] = {k: self.instances[k] for k in ("youtube.com", "x.com", "reddit.com", "google.com")}   # the package's own first front ends
        return self

    def stop(self):
        L.stop_browser(getattr(self, "proc", None))
        sleep(1.0)
        if getattr(self, "site", None):
            self.site.stop()
        if getattr(self, "xv", None):
            self.xv.stop()
        for d in (getattr(self, "profile", None), getattr(self, "root", None), getattr(self, "home", None)):
            if d:
                shutil.rmtree(d, ignore_errors=True)

    def __enter__(self):
        try:
            return self.start()
        except BaseException:
            self.stop()
            raise

    def __exit__(self, *a):
        self.stop()

    def shot(self, name, scale=1920):
        p = os.path.join(self.out, f"_{name}.png")
        L.grab(self.xv, p, scale)
        return p

    def pages(self):
        return [t for t in L.list_targets(self.port) if t["type"] == "page"]

    def close_welcome(self, wait=15.0):
        """A new install opens its setup page in a tab of its own, in front. It is closed (before anything is recorded) and the first page is
        brought back to the front, so every take starts on the page it names."""
        import time
        end = time.time() + wait
        while time.time() < end:
            welcome = [t for t in self.pages() if "welcome.html" in t["url"]]
            if welcome:
                break
            sleep(0.2)
        for t in welcome:
            urllib.request.urlopen(f"http://127.0.0.1:{self.port}/json/close/{t['id']}", timeout=5).read()
        sleep(0.4)
        for t in self.pages():
            if self.first in t["url"]:
                urllib.request.urlopen(f"http://127.0.0.1:{self.port}/json/activate/{t['id']}", timeout=5).read()
        sleep(0.4)

    def page_target(self, part):
        return Target(self.port, lambda t: t["type"] == "page" and part in t["url"])
